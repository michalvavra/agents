// One ACP session in an agy process of its own: its private home, its model and thinking level, the prompt under way
// and what it uses. Closing it leaves nothing behind. It answers one prompt, or is kept for a Pi Roam conversation: that
// one lives on between stream calls, so it knows what it was told of the transcript, which of its tool calls Pi Roam was
// shown, and when it has waited too long.

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
	type Api,
	type AssistantMessage,
	getCurrentSystemPrompt,
	type Message,
	type Model,
	type SimpleStreamOptions,
	type Tool,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import { AcpClient, type AcpConfigOption, type AcpPromptResult } from "./acp-client.ts";
import type { AcpUpdate } from "./acp-updates.ts";
import { requireAgyCommand } from "./agy-cli.ts";
import { type AgyHome, makeAgyHome } from "./agy-home.ts";
import { decideAgyPermission } from "./agy-permissions.ts";
import type { PromptBlock, SpokenMessage } from "./prompt-text.ts";
import type { ParkedCall, ToolRoute } from "./tool-bridge.ts";
import { TurnUsage } from "./turn-usage.ts";

/** The model a request asks for, and how: what a session is started with. */
export type AgyModelRequest = {
	readonly model: Model<Api>;
	readonly options: Pick<SimpleStreamOptions, "env" | "reasoning" | "sessionId" | "signal">;
};

/** agy's work on one prompt. It can outlast the stream call that sent it, while Pi Roam runs a tool. */
type AgyPrompt = {
	readonly result: Promise<AcpPromptResult>;
	/** Whether `result` is there, or failed. */
	settled: boolean;
};

/** One agy process with one ACP session. */
export class AgySession {
	readonly usage = new TurnUsage();
	/** Hears agy's text and thoughts; without it they are dropped. */
	onUpdate: ((update: AcpUpdate) => void) | undefined;
	/** The prompt agy works on, or ended last. */
	current: AgyPrompt | undefined;
	/** Whether a request of agy's was refused in the current prompt: the model may need telling what to use instead. */
	refusedTool = false;
	readonly #home: AgyHome;
	readonly #client: AcpClient;
	readonly #route: ToolRoute | undefined;
	#acpSessionId = "";
	#configOptions: readonly AcpConfigOption[] = [];
	/** The model and level set last, to set them only when they change. */
	#applied: { readonly model: string; readonly level: string | undefined } | undefined;
	#closing: Promise<void> | undefined;

	/** Starts agy for `request`, with Pi Roam's tools at `route` when there are any. Throws when there is no CLI. */
	constructor({ options }: AgyModelRequest, route?: ToolRoute) {
		const env = { ...process.env, ...options.env };
		const command = requireAgyCommand(env);
		const home = makeAgyHome(route?.config);
		this.#home = home;
		this.#route = route;
		try {
			this.#client = new AcpClient({
				command,
				env,
				home,
				onUpdate: (update) => {
					if (update.kind === "usage") this.usage.update(update.contextTokens, update.turn);
					this.onUpdate?.(update);
				},
				onPermission: (params) => {
					const { kind, answer } = decideAgyPermission(params, home);
					if (kind === "refused") this.refusedTool = true;
					return answer;
				},
			});
		} catch (error) {
			home.remove();
			throw error;
		}
	}

	/** Whether it can take another prompt. */
	get usable(): boolean {
		return this.#client.usable;
	}

	/** Opens the ACP session with the requested model. */
	async start(request: AgyModelRequest): Promise<void> {
		await this.#client.initialize();
		const { sessionId, configOptions } = await this.#client.newSession();
		this.#acpSessionId = sessionId;
		this.#configOptions = configOptions;
		await this.applyModel(request);
	}

	/** Sets the requested model and thinking level where they changed. */
	async applyModel({ model, options }: AgyModelRequest): Promise<void> {
		// `null` stands for a level the model doesn't have: like none, it isn't set.
		const level =
			options.reasoning === undefined ? undefined : (model.thinkingLevelMap?.[options.reasoning] ?? undefined);
		if (this.#applied?.model === model.id && this.#applied.level === level) return;
		await this.#setOption("model", model.id);
		// After the model: one whose thinking can't be set takes the option away.
		if (level !== undefined) await this.#setOption("thought_level", level);
		this.#applied = { model: model.id, level };
	}

	/** Sends a prompt; `current` is then agy's work on it. */
	prompt(blocks: readonly PromptBlock[]): AgyPrompt {
		this.usage.begin();
		this.refusedTool = false;
		const prompt: AgyPrompt = { result: this.#client.prompt(this.#acpSessionId, blocks), settled: false };
		const settle = () => {
			prompt.settled = true;
		};
		prompt.result.then(settle, settle);
		this.current = prompt;
		return prompt;
	}

	/** Asks agy to end the prompt under way. */
	cancel(): void {
		if (this.current?.settled === false) this.#client.cancel(this.#acpSessionId);
	}

	/** Lets agy close its session by itself, then closes. For one that is done. */
	async finish(): Promise<void> {
		await this.#client.closeSession(this.#acpSessionId);
		await this.close();
	}

	/** Ends agy and answers once its process and its folder are gone. Never rejects; a second call waits too. */
	close(): Promise<void> {
		this.#closing ??= this.#end();
		return this.#closing;
	}

	async #end(): Promise<void> {
		this.#route?.close();
		this.cancel();
		await this.#client.close();
		// Only now: agy writes there until it exits.
		this.#home.remove();
	}

	async #setOption(id: string, value: string): Promise<void> {
		if (!offersConfigValue(this.#configOptions, id, value)) return;
		const options = await this.#client.setConfigOption(this.#acpSessionId, id, value);
		// None: agy doesn't list them, so what is known stands.
		if (options.length > 0) this.#configOptions = options;
	}
}

/** Whether a session with `options` takes `value` for option `id`; one that lists nothing takes anything. */
function offersConfigValue(options: readonly AcpConfigOption[], id: string, value: string): boolean {
	if (options.length === 0) return true;
	const option = options.find((each) => each.id === id);
	return option !== undefined && (option.values.length === 0 || option.values.includes(value));
}

/** What a tool call of a prompt that a newer message replaced is answered with. */
const SUPERSEDED_CALL = "The turn was superseded by a new message.";

/** What the live session knows of the transcript. */
type ToldTranscript = {
	/** What was said, by all but the system: a digest of each message, agy's own last answer included. */
	readonly said: readonly string[];
	readonly systemPrompt: string;
};

/** The agy session of one Pi Roam conversation, with its tools at `route`. */
export class AgyConversation extends AgySession {
	/** Pi Roam's id of the conversation. */
	readonly sessionId: string;
	readonly route: ToolRoute;
	/** agy reads the tools once, as it starts. */
	readonly #openedWith: readonly Tool[];
	/** The parked calls Pi Roam has; one that came after the stream call ended isn't among them yet. */
	readonly #shown = new Set<string>();
	#told: ToldTranscript | undefined;
	#idleTimer: NodeJS.Timeout | undefined;

	constructor(sessionId: string, request: AgyModelRequest, route: ToolRoute) {
		super(request, route);
		this.sessionId = sessionId;
		this.route = route;
		this.#openedWith = route.tools;
	}

	/** The system prompt agy was last told; `undefined` before the first prompt. */
	get toldSystemPrompt(): string | undefined {
		return this.#told?.systemPrompt;
	}

	/** Whether agy was started with `tools`. */
	hasTools(tools: readonly Tool[]): boolean {
		const opened = this.#openedWith;
		return opened.length === tools.length && opened.every((tool, index) => isSameTool(tool, tools[index]!));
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

/** Whether agy would be told the same of both tools. */
function isSameTool(left: Tool, right: Tool): boolean {
	return (
		left.name === right.name &&
		left.description === right.description &&
		(left.parameters === right.parameters || isDeepStrictEqual(left.parameters, right.parameters))
	);
}

/** The messages of all but the system. The system's are compared by what they come to: the prompt and the tools now. */
function spokenMessages(messages: readonly Message[]): SpokenMessage[] {
	return messages.filter((message) => message.role !== "system");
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

/** `value` with its fields in one order at every depth: a stored tool call may come back with another. */
function withSortedFields(_key: string, value: unknown): unknown {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
	return Object.fromEntries(Object.entries(value).toSorted(([left], [right]) => (left < right ? -1 : 1)));
}
