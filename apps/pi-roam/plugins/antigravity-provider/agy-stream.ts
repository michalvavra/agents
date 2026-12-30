// The pi-ai provider over `agy acp`. With tools and a conversation, agy keeps its session between stream calls
// (agy-turn.ts); without (a plain question, a compaction), one process answers the transcript as a single prompt.

import {
	type Api,
	type AssistantMessageEventStream,
	createProvider,
	getCurrentTools,
	type Provider,
	type SimpleStreamOptions,
	type StreamFunction,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import { redactedErrorText } from "../../shared/secret-redaction.ts";
import type { AgyModelRequest } from "./agy-session.ts";
import type { AgySessions } from "./agy-sessions.ts";
import { runAgyTurn } from "./agy-turn.ts";
import { type AnswerEnd, AnswerWriter, answerEndOf } from "./answer-writer.ts";
import { ANTIGRAVITY_API_ID, ANTIGRAVITY_PROVIDER_ID, ANTIGRAVITY_PROVIDER_NAME } from "./own.ts";
import { buildPromptBlocks, buildTranscriptText } from "./prompt-text.ts";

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
