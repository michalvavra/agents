// The stream-json transport as a pi-ai provider: a request of Pi's prepared for Claude Code, run in the worker's pool
// and streamed back as pi-ai's events.

import {
	type Api,
	type AssistantMessage,
	type AssistantMessageDiagnostic,
	type AssistantMessageEventStream,
	collapseSystemMessages,
	createAssistantMessageEventStream,
	createProvider,
	getCurrentSystemPrompt,
	getCurrentTools,
	getInitialSystemMessage,
	getSystemMessageText,
	type JsonObject,
	type Model,
	type Provider,
	type SimpleStreamOptions,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import { type ClaudeCodeRoute, claudeCodeRouteOf } from "./claude-models.ts";
import type { ClaudeTurnInput } from "./claude-process.ts";
import type { ClaudeProcessPool } from "./claude-process-pool.ts";
import { type NativeToolDeclaration, prepareClaudeTools } from "./claude-tools.ts";
import { CLAUDE_CODE_BASE_URL, CLAUDE_CODE_PROVIDER_ID, CLAUDE_CODE_PROVIDER_NAME } from "./own.ts";
import { initialSystemMessagesOf } from "./replay-carrier.ts";
import {
	NATIVE_TOOL_CHANGES_BETA,
	prepareNativeToolChanges,
	prepareReplayFrames,
	prepareReplayMessages,
} from "./replay-frames.ts";
import { emptyAnswer, StreamTranslator } from "./stream-translator.ts";
import { describeTurnError } from "./turn-outcome.ts";

/** The fields of a request on `route` that Claude Code has no option for: its tools, output cap and thinking. */
export function claudeExtraBody(
	route: ClaudeCodeRoute,
	tools: readonly NativeToolDeclaration[],
	{ maxTokens, reasoning }: Pick<SimpleStreamOptions, "maxTokens" | "reasoning"> = {},
): Record<string, unknown> {
	const body = { tools, ...(maxTokens === undefined ? {} : { max_tokens: maxTokens }) };
	if (reasoning) {
		return {
			...body,
			...(route.adaptiveThinking ? { thinking: { type: "adaptive", display: "summarized" } } : {}),
			output_config: { effort: reasoning === "minimal" ? "low" : reasoning },
		};
	}
	// Models such as Opus 5.5 refuse `disabled`: the lowest adaptive effort comes closest.
	if (!route.disabledThinking) return { ...body, thinking: { type: "adaptive" }, output_config: { effort: "low" } };
	// Claude Code's own edits of old thinking are invalid without thinking.
	return { ...body, thinking: { type: "disabled" }, context_management: { edits: [] } };
}

/** Pi's request as a turn of Claude Code's, with the tools' names to translate its answer back. */
function prepareTurn(
	model: Model<Api>,
	source: TranscriptContext,
	options: SimpleStreamOptions | undefined,
): { readonly input: ClaudeTurnInput; readonly piNames: ReadonlyMap<string, string> } {
	const route = claudeCodeRouteOf(model);
	const context = { ...source, messages: prepareReplayMessages(source.messages, model) };
	const changes = prepareNativeToolChanges(context.messages, route.nativeToolChanges);
	// Without native tool changes, the request states the system prompt and tools as they are now.
	const { messages } = changes === undefined ? collapseSystemMessages(context) : context;
	const initial = getInitialSystemMessage(messages);
	const nativePrompt = initial === undefined ? "" : getSystemMessageText(initial);
	const { manifest, nativeTools, piNames } = prepareClaudeTools(getCurrentTools(messages));
	return {
		piNames,
		input: {
			model: route.route,
			cwd: process.cwd(),
			frames: prepareReplayFrames(messages),
			systemPrompt: changes === undefined ? getCurrentSystemPrompt(messages) : nativePrompt,
			manifest,
			extraBody: claudeExtraBody(route, changes?.requestTools ?? nativeTools, options),
			signal: options?.signal,
			timeoutMs: options?.timeoutMs,
			env: options?.env,
			initialSystemMessages: initialSystemMessagesOf(messages),
			systemInjections: changes?.systemInjections,
			betas: changes === undefined ? undefined : [NATIVE_TOOL_CHANGES_BETA],
			// A request that wants no cache (a compaction's) is no part of the conversation a warm process continues.
			sessionId: options?.cacheRetention === "none" ? undefined : options?.sessionId,
		},
	};
}

/** A diagnostic of a turn, stored with its answer. */
function turnDiagnostic(type: string, details: object): AssistantMessageDiagnostic {
	// Plain data of the turn's, partly Claude Code's own JSON.
	return { type, timestamp: Date.now(), details: details as JsonObject };
}

/** Streams the answer to `context` by `model`, a definition of this plugin's server, through `pool`. */
export function streamClaudeTurn(
	pool: ClaudeProcessPool,
	model: Model<Api>,
	context: TranscriptContext,
	options?: SimpleStreamOptions,
): AssistantMessageEventStream {
	const stream = createAssistantMessageEventStream();
	const answer = emptyAnswer(model);
	// Never rejects: a failure ends the stream as an answer with an error.
	void answerTurn(pool, model, context, options, answer, stream);
	return stream;
}

async function answerTurn(
	pool: ClaudeProcessPool,
	model: Model<Api>,
	context: TranscriptContext,
	options: SimpleStreamOptions | undefined,
	answer: AssistantMessage,
	stream: AssistantMessageEventStream,
): Promise<void> {
	try {
		const { input, piNames } = prepareTurn(model, context, options);
		const translator = new StreamTranslator(model, answer, stream, piNames);
		stream.push({ type: "start", partial: answer });
		const output = await pool.run({ ...input, onEvent: (event) => translator.translate(event) });
		translator.finish(output.message, output.usage, output.initialSystemMessages);
		if (options?.reasoning) answer.providerThinkingLevel = options.reasoning;
		answer.diagnostics = [
			...(answer.diagnostics ?? []),
			turnDiagnostic("claude-code.turn-relay", output.relay),
			...(output.rateLimit ? [turnDiagnostic("claude-code.rate-limit", output.rateLimit)] : []),
		];
		const { stopReason, errorMessage } = answer;
		if (stopReason === "error" || stopReason === "aborted" || stopReason === "pending") {
			throw new Error(errorMessage || `Claude Code ended with ${stopReason}`);
		}
		stream.push({ type: "done", reason: stopReason, message: answer });
	} catch (error) {
		const reason = options?.signal?.aborted ? "aborted" : "error";
		answer.stopReason = reason;
		answer.errorMessage = describeTurnError(error);
		stream.push({ type: "error", reason, error: answer });
	}
	stream.end();
}

/** The provider whose requests run in `pool`. Pi keeps its models: the server's definitions. */
export function createClaudeStreamProvider(pool: ClaudeProcessPool): Provider {
	const stream = (model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) =>
		streamClaudeTurn(pool, model, context, options);
	return createProvider({
		id: CLAUDE_CODE_PROVIDER_ID,
		name: CLAUDE_CODE_PROVIDER_NAME,
		baseUrl: CLAUDE_CODE_BASE_URL,
		auth: {
			apiKey: {
				name: "Claude Code login",
				// pi-ai wants an auth of every provider. Pi's own comes from the server (`authorize`), without a secret.
				resolve: async () => ({ auth: { apiKey: "external-process" }, source: "Claude Code CLI" }),
			},
		},
		models: [],
		api: { stream, streamSimple: stream },
	});
}
