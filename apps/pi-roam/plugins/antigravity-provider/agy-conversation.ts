// The agy session of one Pi Roam conversation. It lives on between stream calls, so it knows what it was told of the
// transcript, which of its tool calls Pi Roam was shown, and when it has waited too long.

import {
	type Api,
	getCurrentSystemPrompt,
	type Model,
	type Tool,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import { type AgyModelRequest, AgySession } from "./agy-session.ts";
import type { ParkedCall, ToolRoute } from "./tool-bridge.ts";

/** What a tool call of a prompt that a newer message replaced is answered with. */
const SUPERSEDED_CALL = "The turn was superseded by a new message.";

/** What the live session was last sent of the transcript. */
type ToldTranscript = {
	readonly messageCount: number;
	readonly lastTimestamp: number | undefined;
	readonly systemPrompt: string;
};

/** What tells one set of tools from another. */
function toolSetKey(tools: readonly Tool[]): string {
	return JSON.stringify(tools.map(({ name, description, parameters }) => [name, description, parameters]));
}

/** The agy session of one Pi Roam conversation, with its tools at `route`. */
export class AgyConversation extends AgySession {
	/** Pi Roam's id of the conversation. */
	readonly sessionId: string;
	readonly route: ToolRoute;
	/** agy reads the tools once, as it starts. */
	readonly #openedWith: string;
	/** The parked calls Pi Roam has; one that came after the stream call ended isn't among them yet. */
	readonly #shown = new Set<string>();
	#told: ToldTranscript | undefined;
	#idleTimer: NodeJS.Timeout | undefined;

	constructor(sessionId: string, request: AgyModelRequest, route: ToolRoute) {
		super(request, route);
		this.sessionId = sessionId;
		this.route = route;
		this.#openedWith = toolSetKey(route.tools);
	}

	/** The system prompt agy was last told; `undefined` before the first prompt. */
	get toldSystemPrompt(): string | undefined {
		return this.#told?.systemPrompt;
	}

	/** Whether agy was started with `tools`. */
	hasTools(tools: readonly Tool[]): boolean {
		return this.#openedWith === toolSetKey(tools);
	}

	/** Notes that agy now has the transcript as it is in `context`. */
	noteTold({ messages }: TranscriptContext): void {
		this.#told = {
			messageCount: messages.length,
			lastTimestamp: messages.at(-1)?.timestamp,
			systemPrompt: getCurrentSystemPrompt(messages),
		};
	}

	/**
	 * Whether `context` only goes on from what agy was told: not rewound or compacted, and with no answer of another
	 * model since, which agy never saw.
	 */
	follows({ messages }: TranscriptContext, model: Model<Api>): boolean {
		const told = this.#told;
		if (told === undefined) return true;
		if (messages.length < told.messageCount) return false;
		if (messages[told.messageCount - 1]?.timestamp !== told.lastTimestamp) return false;
		return messages
			.slice(told.messageCount)
			.every(
				(message) =>
					message.role !== "assistant" || (message.api === model.api && message.provider === model.provider),
			);
	}

	/** The parked calls, from now on known to Pi Roam. */
	showParkedCalls(): readonly ParkedCall[] {
		const calls = this.route.parked;
		for (const { toolCallId } of calls) this.#shown.add(toolCallId);
		return calls;
	}

	/** Whether Pi Roam has this call. */
	wasShown({ toolCallId }: ParkedCall): boolean {
		return this.#shown.has(toolCallId);
	}

	/**
	 * Ends the prompt under way for a newer one, and waits until it has: nothing of it can reach the next. Tools it
	 * still calls are refused. False when agy didn't survive it.
	 */
	async supersede(): Promise<boolean> {
		const { current, route } = this;
		route.onCall = () => route.refuseAll(SUPERSEDED_CALL);
		route.refuseAll(SUPERSEDED_CALL);
		this.cancel();
		try {
			await current?.result;
			return this.usable;
		} catch {
			return false;
		} finally {
			route.onCall = undefined;
		}
	}

	/** Calls `onTimeout` unless `stopWaiting` comes within `ms`. It doesn't keep the worker running. */
	startWaiting(ms: number, onTimeout: () => void): void {
		this.stopWaiting();
		this.#idleTimer = setTimeout(onTimeout, ms).unref();
	}

	/** Pi Roam goes on with the conversation. */
	stopWaiting(): void {
		clearTimeout(this.#idleTimer);
		this.#idleTimer = undefined;
	}

	override close(): Promise<void> {
		this.stopWaiting();
		return super.close();
	}
}
