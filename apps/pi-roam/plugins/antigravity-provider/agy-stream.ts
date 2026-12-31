// The pi-ai provider over `agy acp`, and how one stream call is answered. Without tools or a conversation (a plain
// question, a compaction), one process answers the transcript as a single prompt. With both, agy keeps its session
// between stream calls, and its turn can span several of them: a tool call of its ends the call with `toolUse`, Pi Roam
// runs the tool, and the next call answers it and agy goes on. Each step of that does one part and says what comes next;
// `runAgyTurn` puts them together.

import {
	type Api,
	type AssistantMessageEventStream,
	createProvider,
	getCurrentSystemPrompt,
	getCurrentTools,
	type Provider,
	type SimpleStreamOptions,
	type StreamFunction,
	type ToolResultMessage,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import { redactedErrorText } from "../../shared/secret-redaction.ts";
import type { AcpPromptResult } from "./acp-client.ts";
import type { AgyConversation } from "./agy-conversation.ts";
import { BRIDGE_SERVER } from "./agy-home.ts";
import type { AgyModelRequest } from "./agy-session.ts";
import type { AgySessions } from "./agy-sessions.ts";
import { type AnswerEnd, AnswerWriter, answerEndOf } from "./answer-writer.ts";
import { ANTIGRAVITY_API_ID, ANTIGRAVITY_PROVIDER_ID, ANTIGRAVITY_PROVIDER_NAME } from "./own.ts";
import {
	buildFollowUpText,
	buildPromptBlocks,
	buildTranscriptText,
	type PromptBlock,
	trailingUserMessages,
} from "./prompt-text.ts";
import type { McpContent, McpToolResult } from "./tool-bridge.ts";

/** Streams with Pi Roam's options. */
export type AgyStreamFunction = StreamFunction<Api, SimpleStreamOptions>;

/** One request for a stream. */
type StreamRequest = AgyModelRequest & {
	readonly sessions: AgySessions;
	readonly context: TranscriptContext;
	readonly writer: AnswerWriter;
};

/** Answers in conversation `sessionId`, whose session is closed unless the answer came through. */
async function answerInConversation(request: StreamRequest, sessionId: string): Promise<AnswerEnd> {
	const { sessions, options } = request;
	const stop = () => void sessions.closeConversation(sessionId);
	options.signal?.addEventListener("abort", stop, { once: true });
	let end: AnswerEnd = { kind: "aborted" };
	try {
		options.signal?.throwIfAborted();
		end = await runAgyTurn({ ...request, sessionId, startupRetries: 0, emptyRetries: 0, nudge: undefined });
		return end;
	} finally {
		options.signal?.removeEventListener("abort", stop);
		if (end.kind !== "done" || options.signal?.aborted) await sessions.closeConversation(sessionId);
	}
}

/** Answers the transcript as one prompt to a process of its own: no tools, no retries. */
async function answerOnce({ sessions, context, writer, model, options }: StreamRequest): Promise<AnswerEnd> {
	const { sessionId, signal } = options;
	const live = sessionId === undefined ? undefined : sessions.findConversation(sessionId);
	// A turn of that conversation, which its process would know nothing of (one still starting is told all of it). A compaction is none: it may even be made
	// while the conversation goes on, and asks about it in a transcript of its own.
	if (live?.toldSystemPrompt !== undefined && live.follows(context)) void sessions.closeSession(live);
	const prompt = buildTranscriptText(context);
	const session = await sessions.openOneShot({ model, options });
	const stop = () => void sessions.closeSession(session);
	signal?.addEventListener("abort", stop, { once: true });
	try {
		session.onUpdate = (update) => {
			if (update.kind === "text") writer.writeText(update.delta);
			else if (update.kind === "thought") writer.writeThinking(update.delta);
		};
		const { stopReason, usage } = await session.prompt(buildPromptBlocks(prompt, context.messages)).result;
		writer.addUsage(session.usage, { final: usage, prompt });
		// Not awaited: the answer is there. `sessions` waits for it when the worker ends.
		void sessions.finishSession(session);
		return answerEndOf(stopReason);
	} catch (error) {
		await sessions.closeSession(session);
		throw error;
	} finally {
		signal?.removeEventListener("abort", stop);
	}
}

/** Runs one request and writes its end, once what it leaves behind is gone. */
async function answerRequest(request: StreamRequest, sessionId: string | undefined): Promise<void> {
	let end: AnswerEnd;
	try {
		end = await (sessionId === undefined ? answerOnce(request) : answerInConversation(request, sessionId));
	} catch (error) {
		end = { kind: "failed", message: redactedErrorText(error) };
	}
	// Closing agy for an abort makes whatever waited for it fail.
	request.writer.end(request.options.signal?.aborted ? { kind: "aborted" } : end);
}

/** The stream over the agy processes of `sessions`. */
export function createAgyStream(sessions: AgySessions): AgyStreamFunction {
	return (model, context, options = {}): AssistantMessageEventStream => {
		const writer = new AnswerWriter(model);
		const sessionId = getCurrentTools(context.messages).length > 0 ? options.sessionId : undefined;
		// Never rejects: whatever goes wrong ends the stream as its error.
		void answerRequest({ sessions, model, context, options, writer }, sessionId);
		return writer.stream;
	};
}

/** The pi-ai provider a session worker streams through. Its models come from the server, its login is agy's. */
export function createAntigravityProvider(sessions: AgySessions): Provider {
	const stream = createAgyStream(sessions);
	return createProvider({
		id: ANTIGRAVITY_PROVIDER_ID,
		name: ANTIGRAVITY_PROVIDER_NAME,
		auth: { apiKey: { name: ANTIGRAVITY_PROVIDER_NAME, resolve: async () => ({ auth: {} }) } },
		models: [],
		api: { [ANTIGRAVITY_API_ID]: { stream, streamSimple: stream } },
	});
}

/** Sent with each prompt: agy's own tools look usable to the model until one is refused. */
const TOOLS_NOTE = `\n\nTools: use only the tools of the ${BRIDGE_SERVER} MCP server. Your native file, shell, browser and web tools are disabled here and calls to them are refused. The user's files are reachable only through the ${BRIDGE_SERVER} tools, not in your workspace folder. One exception: when a tool's output was truncated and saved to a file, read the rest of that file with your native read_file.`;

/** How often a prompt is asked again in a new process after agy failed to load its models. */
const STARTUP_RETRIES = 2;
const STARTUP_FAILED = "Antigravity could not load its model catalog.";
/** How often agy is told to go on after it ended its turn without an answer. */
const EMPTY_ANSWER_RETRIES = 2;
const EMPTY_ANSWER_FAILED = "Antigravity ended the turn without an answer. Send the message again.";
/** How much text is held back, so that a startup error agy gives as its answer is dropped instead of shown. */
const HELD_TEXT_LENGTH = 120;

/** One stream call under way. */
export type AgyTurnRun = AgyModelRequest & {
	readonly sessions: AgySessions;
	readonly sessionId: string;
	readonly context: TranscriptContext;
	readonly writer: AnswerWriter;
	startupRetries: number;
	emptyRetries: number;
	/** Sent as the next prompt instead of the conversation. */
	nudge: string | undefined;
};

/** What a step came to: the call's end, or what to do next. */
export type AgyTurnStep =
	/** Tool calls went to Pi Roam: the call ends, agy waits. */
	| { readonly kind: "parked" }
	/** Ask the same again in a new process. */
	| { readonly kind: "retry" }
	/** Send the next prompt, or go on with the one under way. */
	| { readonly kind: "continue" }
	| { readonly kind: "done"; readonly reason: "stop" | "length" | "toolUse" }
	| { readonly kind: "aborted" }
	| { readonly kind: "failed"; readonly message: string };

/** What waiting for agy came to. */
export type AgyTurnWait =
	| Extract<AgyTurnStep, { kind: "parked" | "aborted" | "failed" }>
	| { readonly kind: "startupError" }
	| { readonly kind: "finished"; readonly result: AcpPromptResult };

const PARKED = { kind: "parked" } as const;
const CONTINUE = { kind: "continue" } as const;
const ABORTED = { kind: "aborted" } as const;

/** Whether agy's answer is its complaint that it has no models yet, as after a network hiccup at its start. */
function isStartupError(text: string): boolean {
	return text.includes("plan model not specified") || text.includes("failed to construct executor");
}

/** What agy is told after it ended its turn without an answer. */
function emptyAnswerNudge(refusedTool: boolean): string {
	return refusedTool
		? `Your previous turn ended because it used a native tool, which is disabled here. Use only the ${BRIDGE_SERVER} MCP tools for files, shell and other work, and go on with the task.`
		: `Your previous turn ended without a reply. Reply to the last message now; call a ${BRIDGE_SERVER} tool first if you need to act. Do not repeat tool calls that already succeeded.`;
}

function mcpResultOf({ content, isError }: ToolResultMessage): McpToolResult {
	const items = content.map((item): McpContent =>
		item.type === "text"
			? { type: "text", text: item.text }
			: { type: "image", data: item.data, mimeType: item.mimeType },
	);
	return isError ? { content: items, isError: true } : { content: items };
}

/** Waits `ms`, or until `signal` aborts. */
async function pauseUnlessAborted(ms: number, signal: AbortSignal | undefined): Promise<void> {
	if (signal?.aborted) return;
	const { promise, resolve } = Promise.withResolvers<void>();
	const timer = setTimeout(resolve, ms);
	const stop = () => resolve();
	signal?.addEventListener("abort", stop, { once: true });
	await promise;
	clearTimeout(timer);
	signal?.removeEventListener("abort", stop);
}

/** Keeps agy for the next stream call, once this one's answer is written. */
function keepConversation({ sessions, context, writer }: AgyTurnRun, conversation: AgyConversation): void {
	conversation.noteAnswered(context, writer.message);
	sessions.keepWaiting(conversation);
}

/** Gives agy's parked calls to Pi Roam; agy keeps waiting for their results. */
function parkConversation(run: AgyTurnRun, conversation: AgyConversation): AgyTurnStep {
	run.writer.writeToolCalls(conversation.showParkedCalls());
	run.writer.addUsage(conversation.usage);
	keepConversation(run, conversation);
	return PARKED;
}

/**
 * Answers the calls agy waits with, from the tool results in the transcript. Where agy can't go on from them (the
 * transcript changed, no result came, its process went) its session is closed, and the next step starts anew. A user
 * message after the results steers: the turn under way ends for it.
 */
export async function resumeParkedCalls(run: AgyTurnRun): Promise<AgyTurnStep> {
	const { sessions, sessionId, context } = run;
	const conversation = sessions.findConversation(sessionId);
	if (conversation === undefined) return CONTINUE;
	conversation.stopWaiting();
	const { route } = conversation;
	const waiting = route.parked;
	if (!conversation.follows(context) || (waiting.length > 0 && conversation.current?.settled !== false)) {
		await sessions.closeSession(conversation);
		return CONTINUE;
	}
	if (waiting.length === 0) return CONTINUE;

	const results = new Map(
		context.messages.flatMap((message) => (message.role === "toolResult" ? [[message.toolCallId, message]] : [])),
	);
	let answered = 0;
	for (const call of waiting) {
		const result = results.get(call.toolCallId);
		if (result !== undefined) {
			route.answer(call.toolCallId, mcpResultOf(result));
			answered++;
		} else if (conversation.wasShown(call)) {
			route.refuse(call.toolCallId, "No tool result arrived for this call.");
		}
	}
	const steered = trailingUserMessages(context).length > 0;
	// What still waits came after the last stream call ended: Pi Roam hasn't seen it. Steering refuses it below.
	if (route.parked.length > 0 && !steered) return parkConversation(run, conversation);
	// Without any result the calls were lost, as after a restart.
	const goesOn = answered > 0 && (!steered || (await conversation.supersede()));
	if (!goesOn) await sessions.closeSession(conversation);
	return CONTINUE;
}

/** The conversation's session: the live one while it has the transcript and the tools, else a new one. */
export async function ensureSession(run: AgyTurnRun): Promise<AgyConversation> {
	const { sessions, sessionId, model, context, options } = run;
	const tools = getCurrentTools(context.messages);
	const live = sessions.findConversation(sessionId);
	const midTurn = live?.current?.settled === false;
	if (live !== undefined && (midTurn || (live.follows(context) && live.hasTools(tools)))) {
		live.route.tools = tools;
		return live;
	}
	return sessions.openConversation({ sessionId, tools, model, options });
}

/** What agy is sent next: a nudge, the whole transcript for a session new to it, or only what is new. */
function nextPromptBlocks({ context, nudge }: AgyTurnRun, told: string | undefined): PromptBlock[] {
	// Only to a session that knows what it is about: agy may have died since.
	if (nudge !== undefined && told !== undefined) return buildPromptBlocks(nudge, []);
	const news = trailingUserMessages(context);
	if (told === undefined || news.length === 0) {
		return buildPromptBlocks(`${buildTranscriptText(context)}${TOOLS_NOTE}`, context.messages);
	}
	const systemPrompt = getCurrentSystemPrompt(context.messages);
	const changed = systemPrompt !== "" && systemPrompt !== told ? systemPrompt : undefined;
	return buildPromptBlocks(`${buildFollowUpText(news, changed)}${TOOLS_NOTE}`, news);
}

/** Sends the next prompt, unless agy goes on with the one it has. */
export async function startPrompt(run: AgyTurnRun, conversation: AgyConversation): Promise<void> {
	if (conversation.current?.settled === false) return;
	await conversation.applyModel(run);
	run.writer.beginPrompt();
	conversation.prompt(nextPromptBlocks(run, conversation.toldSystemPrompt));
	conversation.noteTold(run.context);
	run.nudge = undefined;
}

/** Writes agy's text on in pieces, each once it is known not to be a startup error. */
class HeldAnswerText {
	readonly #writer: AnswerWriter;
	#held = "";
	#startupError = false;

	constructor(writer: AnswerWriter) {
		this.#writer = writer;
	}

	get startupError(): boolean {
		return this.#startupError;
	}

	add(delta: string): void {
		this.#held += delta;
		this.#startupError ||= isStartupError(this.#held);
		if (this.#held.length >= HELD_TEXT_LENGTH) this.flush();
	}

	flush(): void {
		if (this.#held !== "" && !this.#startupError) this.#writer.writeText(this.#held);
		this.#held = "";
	}
}

/** Writes what agy says until its turn ends or it calls tools; calls that come together are taken together. */
export async function waitForTurn(run: AgyTurnRun, conversation: AgyConversation): Promise<AgyTurnWait> {
	const { sessions, writer, options } = run;
	const { route, current } = conversation;
	if (current === undefined) throw new Error("There is no prompt to wait for.");
	const text = new HeldAnswerText(writer);
	const { promise: released, resolve: release } = Promise.withResolvers<void>();
	let window: NodeJS.Timeout | undefined;
	const collectCalls = () => {
		window ??= setTimeout(release, sessions.timings.parallelWindowMs);
	};
	conversation.onUpdate = (update) => {
		if (update.kind === "text") text.add(update.delta);
		else if (update.kind === "thought") writer.writeThinking(update.delta);
	};
	route.onCall = collectCalls;
	if (route.parked.length > 0) collectCalls();
	current.result.then(
		() => release(),
		() => release(),
	);
	await released;
	clearTimeout(window);
	conversation.onUpdate = undefined;
	route.onCall = undefined;
	text.flush();

	if (options.signal?.aborted) return ABORTED;
	if (!current.settled && route.parked.length > 0) return PARKED;
	try {
		const result = await current.result;
		if (route.parked.length > 0) return PARKED;
		return text.startupError ? { kind: "startupError" } : { kind: "finished", result };
	} catch (error) {
		return { kind: "failed", message: redactedErrorText(error) };
	}
}

/** Decides what an ended turn means: an answer, or another try. */
export async function settleTurn(
	run: AgyTurnRun,
	conversation: AgyConversation,
	ended: Extract<AgyTurnWait, { kind: "startupError" | "finished" }>,
): Promise<AgyTurnStep> {
	const { sessions, writer, options } = run;
	if (ended.kind === "startupError") {
		if (run.startupRetries >= STARTUP_RETRIES) return { kind: "failed", message: STARTUP_FAILED };
		run.startupRetries++;
		await sessions.closeSession(conversation);
		await pauseUnlessAborted(sessions.timings.startupPauseMs, options.signal);
		if (options.signal?.aborted) return ABORTED;
		writer.discard();
		return { kind: "retry" };
	}
	writer.addUsage(conversation.usage, { final: ended.result.usage });
	const end = answerEndOf(ended.result.stopReason);
	// Refusing a tool can cancel agy's turn, or leave it with thoughts alone.
	const cutShort =
		(end.kind === "done" && end.reason === "stop") || (end.kind === "aborted" && conversation.refusedTool);
	if (writer.answered || !cutShort) return end;
	if (run.emptyRetries >= EMPTY_ANSWER_RETRIES) return { kind: "failed", message: EMPTY_ANSWER_FAILED };
	run.emptyRetries++;
	run.nudge = emptyAnswerNudge(conversation.refusedTool);
	return CONTINUE;
}

/** Sends or resumes one prompt and sees it to its end. */
async function runAgyPrompt(run: AgyTurnRun): Promise<AgyTurnStep> {
	const conversation = await ensureSession(run);
	await startPrompt(run, conversation);
	const wait = await waitForTurn(run, conversation);
	switch (wait.kind) {
		case "parked":
			return parkConversation(run, conversation);
		case "startupError":
		case "finished": {
			const step = await settleTurn(run, conversation, wait);
			if (step.kind === "done") keepConversation(run, conversation);
			return step;
		}
		default:
			return wait;
	}
}

/** Runs one stream call up to its end, which the caller writes; what isn't `done` leaves its session to be closed. */
export async function runAgyTurn(run: AgyTurnRun): Promise<AnswerEnd> {
	let step = await resumeParkedCalls(run);
	while (step.kind === "continue" || step.kind === "retry") step = await runAgyPrompt(run);
	return step.kind === "parked" ? { kind: "done", reason: "toolUse" } : step;
}
