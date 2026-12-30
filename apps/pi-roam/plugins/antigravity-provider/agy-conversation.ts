// The agy session of one Pi Roam conversation. It lives on between stream calls, so it knows what it was told of the
// transcript, which of its tool calls Pi Roam was shown, and when it has waited too long.

import { createHash } from "node:crypto";
import {
	type AssistantMessage,
	getCurrentSystemPrompt,
	type Message,
	type Tool,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import { type AgyModelRequest, AgySession } from "./agy-session.ts";
import type { SpokenMessage } from "./prompt-text.ts";
import type { ParkedCall, ToolRoute } from "./tool-bridge.ts";

/** What a tool call of a prompt that a newer message replaced is answered with. */
const SUPERSEDED_CALL = "The turn was superseded by a new message.";

/** What the live session knows of the transcript. */
type ToldTranscript = {
	/** What was said, by all but the system: a digest of each message, agy's own last answer included. */
	readonly said: readonly string[];
	readonly systemPrompt: string;
};

/** `value` with its fields in one order at every depth: a stored tool call may come back with another. */
function withSortedFields(_key: string, value: unknown): unknown {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
	return Object.fromEntries(Object.entries(value).toSorted(([left], [right]) => (left < right ? -1 : 1)));
}

/** A digest of what `message` says: no times, usage or thinking, which a stored answer may keep otherwise. */
function saidDigest(message: SpokenMessage): string {
	const content =
		typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : message.content;
	const items = content.flatMap((item): unknown[] => {
		if (item.type === "text") return [item.text];
		if (item.type === "image") return [[item.mimeType, item.data]];
		return item.type === "toolCall" ? [[item.id, item.name, item.arguments]] : [];
	});
	const about = message.role === "toolResult" ? [message.toolCallId, message.isError] : [];
	return createHash("sha256")
		.update(JSON.stringify([message.role, about, items], withSortedFields))
		.digest("hex");
}

/** The messages of all but the system. The system's are compared by what they come to: the prompt and the tools now. */
function spokenMessages(messages: readonly Message[]): SpokenMessage[] {
	return messages.filter((message) => message.role !== "system");
}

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
		this.#told = { said: spokenMessages(messages).map(saidDigest), systemPrompt: getCurrentSystemPrompt(messages) };
	}

	/** Notes that agy answered `context` with `answer`. The system prompt stays the one it was told with the prompt. */
	noteAnswered({ messages }: TranscriptContext, answer: AssistantMessage): void {
		if (this.#told === undefined) throw new Error("agy answered before it was asked.");
		this.#told = { ...this.#told, said: [...spokenMessages(messages), answer].map(saidDigest) };
	}

	/**
	 * Whether `context` only goes on from what agy knows: every message is still there as agy has it, its own answers too,
	 * and nobody else answered since.
	 */
	follows({ messages }: TranscriptContext): boolean {
		const said = this.#told?.said ?? [];
		const spoken = spokenMessages(messages);
		const news = spoken.slice(said.length);
		return (
			spoken.length >= said.length &&
			said.every((digest, index) => digest === saidDigest(spoken[index]!)) &&
			news.every(({ role }) => role !== "assistant")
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
