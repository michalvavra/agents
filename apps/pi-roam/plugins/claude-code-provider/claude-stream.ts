// The stream-json transport as a pi-ai provider: a request of Pi's prepared for Claude Code, run in the worker's pool
// and streamed back as pi-ai's events. One translator builds one answer of Pi's from Anthropic's stream events, block by
// block, tells its stream each step, and at the end checks what it built against the whole answer the relay captured.

import { isDeepStrictEqual } from "node:util";
import {
	type Api,
	type AssistantMessage,
	type AssistantMessageDiagnostic,
	type AssistantMessageEventStream,
	calculateCost,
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
	parseToolCallArguments,
	type SimpleStreamOptions,
	type StopReason,
	type ToolCall,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import { type ClaudeCodeModel, type ClaudeCodeRoute, claudeCodeRouteOf } from "./claude-models.ts";
import type { ClaudeProcessPool } from "./claude-process-pool.ts";
import type { ClaudeTurnInput } from "./claude-process.ts";
import { type NativeToolDeclaration, piToolName, prepareClaudeTools } from "./claude-tools.ts";
import {
	initialSystemMessagesOf,
	NATIVE_TOOL_CHANGES_BETA,
	newestEffortOf,
	precedingSystemMessagesOf,
	prepareNativeToolChanges,
	prepareReplayFrames,
	prepareReplayMessages,
	replayCarrierDiagnostic,
	type SentSystemMessages,
} from "./conversation-replay.ts";
import type { AnthropicStreamEvent, NativeContentBlock, NativeMessage, NativeUsage } from "./native-protocol.ts";
import { CLAUDE_CODE_BASE_URL, CLAUDE_CODE_PROVIDER_ID, CLAUDE_CODE_PROVIDER_NAME } from "./own.ts";
import { describeTurnError } from "./turn-outcome.ts";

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
		translator.finish(output.message, output.usage, output.systemMessages);
		if (output.effort !== undefined) answer.providerThinkingLevel = output.effort;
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

/** Lets Anthropic drop thinking whose history changed, as by a compaction, instead of refusing the request. */
const THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01";

/** Lets a model that thinks by a budget think between tool calls too. Adaptive thinking does so by itself. */
const INTERLEAVED_THINKING_BETA = "interleaved-thinking-2025-05-14";

/** Pi's request as a turn of Claude Code's, with the tools' names to translate its answer back. */
function prepareTurn(
	model: Model<Api>,
	source: TranscriptContext,
	options: SimpleStreamOptions | undefined,
): { readonly input: ClaudeTurnInput; readonly piNames: ReadonlyMap<string, string> } {
	const route = claudeCodeRouteOf(model);
	const context = { ...source, messages: prepareReplayMessages(source.messages, model) };
	const changes = route.nativeToolChanges ? prepareNativeToolChanges(context.messages) : undefined;
	// Without native tool changes, the request states the system prompt and tools as they are now.
	const { messages } = changes === undefined ? collapseSystemMessages(context) : context;
	const initial = getInitialSystemMessage(messages);
	const nativePrompt = initial === undefined ? "" : getSystemMessageText(initial);
	const effort = requestedEffort(route, options?.reasoning);
	const { manifest, nativeTools, piNames } = prepareClaudeTools(getCurrentTools(messages));
	return {
		piNames,
		input: {
			model: route.route,
			cwd: process.cwd(),
			frames: prepareReplayFrames(messages),
			systemPrompt: changes === undefined ? getCurrentSystemPrompt(messages) : nativePrompt,
			manifest,
			extraBody: claudeExtraBody(
				{ claudeCodeRoute: route, maxTokens: model.maxTokens },
				changes?.requestTools ?? nativeTools,
				options,
			),
			signal: options?.signal,
			timeoutMs: options?.timeoutMs,
			env: options?.env,
			initialSystemMessages: initialSystemMessagesOf(messages),
			systemInjections: changes?.systemInjections,
			precedingSystemMessages: precedingSystemMessagesOf(messages),
			effort:
				effort === undefined
					? undefined
					: { level: effort, isMarked: route.effortMarkers === true, before: newestEffortOf(messages) },
			betas: [
				...(changes === undefined ? [] : [NATIVE_TOOL_CHANGES_BETA]),
				...(route.effortMarkers && effort !== undefined ? [THINKING_BINDING_BETA] : []),
				...(options?.reasoning && effort === undefined ? [INTERLEAVED_THINKING_BETA] : []),
			],
			// A request that wants no cache (a compaction's) is no part of the conversation a warm process continues.
			sessionId: options?.cacheRetention === "none" ? undefined : options?.sessionId,
		},
	};
}

/** The fields of a request of `model`'s that Claude Code has no option for: its tools, output cap and thinking. */
export function claudeExtraBody(
	{ claudeCodeRoute: route, maxTokens: mostTokens }: Pick<ClaudeCodeModel, "claudeCodeRoute" | "maxTokens">,
	tools: readonly NativeToolDeclaration[],
	options: Pick<SimpleStreamOptions, "maxTokens" | "reasoning" | "thinkingBudgets"> = {},
): Record<string, unknown> {
	const { maxTokens, reasoning } = options;
	const body = { tools, ...(maxTokens === undefined ? {} : { max_tokens: maxTokens }) };
	const effort = requestedEffort(route, reasoning);
	if (effort !== undefined) {
		const thinking = {
			type: "adaptive",
			...(reasoning ? { display: "summarized" } : {}),
			...(route.effortMarkers ? { block_binding: { prefix_mismatch_behavior: "drop_block" } } : {}),
		};
		// Where the request rewrite marks the effort per message, this one is part of the cached prompt: it never changes,
		// and is the lowest, as an organization may cap the effort.
		return { ...body, thinking, output_config: { effort: route.effortMarkers ? "low" : effort } };
	}
	// Claude Code's own edits of old thinking are invalid without thinking.
	if (!reasoning) return { ...body, thinking: { type: "disabled" }, context_management: { edits: [] } };
	return { ...body, ...budgetedThinking(reasoning, maxTokens, mostTokens, options.thinkingBudgets) };
}

/** The effort a request on `route` asks for; `undefined`: it doesn't think, or by a budget. */
function requestedEffort(route: ClaudeCodeRoute, reasoning: SimpleStreamOptions["reasoning"]): string | undefined {
	if (reasoning) {
		if (!route.adaptiveThinking) return undefined;
		return reasoning === "minimal" ? "low" : reasoning;
	}
	// Models such as Opus 5.5 refuse `disabled`: the lowest adaptive effort comes closest.
	return route.disabledThinking ? undefined : "low";
}

/** pi-ai's thinking budgets, in tokens. */
const THINKING_BUDGETS = { minimal: 1024, low: 2048, medium: 8192, high: 16_384 };

/** The least left for the answer beside the thinking, and the smallest budget Anthropic takes. */
const MIN_TOKENS = 1024;

/**
 * Thinking of a model without adaptive thinking, by pi-ai's rules: the level's budget on top of the answer's `maxTokens`,
 * within the model's `mostTokens`. Without an output cap Claude Code's own stands, which is above every budget here.
 */
function budgetedThinking(
	level: NonNullable<SimpleStreamOptions["reasoning"]>,
	maxTokens: number | undefined,
	mostTokens: number,
	budgets: SimpleStreamOptions["thinkingBudgets"],
): Record<string, unknown> {
	const budget = { ...THINKING_BUDGETS, ...budgets }[level === "xhigh" || level === "max" ? "high" : level];
	const thinking = { type: "enabled", budget_tokens: budget, display: "summarized" };
	if (maxTokens === undefined) return { thinking };
	const max_tokens = Math.min(maxTokens + budget, mostTokens);
	const budget_tokens = Math.min(budget, Math.max(MIN_TOKENS, max_tokens - MIN_TOKENS));
	return { max_tokens, thinking: { ...thinking, budget_tokens } };
}

/** A diagnostic of a turn, stored with its answer. */
function turnDiagnostic(type: string, details: object): AssistantMessageDiagnostic {
	// Plain data of the turn's, partly Claude Code's own JSON.
	return { type, timestamp: Date.now(), details: details as JsonObject };
}

type AnswerBlock = AssistantMessage["content"][number];

/** An answer of `model`'s with nothing in it yet. */
export function emptyAnswer(model: Model<Api>): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "pending",
		timestamp: Date.now(),
	};
}

/** Builds `answer` from one turn's events. */
export class StreamTranslator {
	readonly #model: Model<Api>;
	readonly #answer: AssistantMessage;
	readonly #stream: AssistantMessageEventStream;
	readonly #piNames: ReadonlyMap<string, string>;
	/** Where each of Anthropic's blocks is in the answer. */
	readonly #positions = new Map<number, number>();
	/** The arguments JSON of each tool call so far, by its place in the answer. */
	readonly #argumentsJson = new Map<number, string>();

	/** Builds `answer`, telling `stream`; `piNames` are Pi's names of the tools by wire name. */
	constructor(
		model: Model<Api>,
		answer: AssistantMessage,
		stream: AssistantMessageEventStream,
		piNames: ReadonlyMap<string, string>,
	) {
		this.#model = model;
		this.#answer = answer;
		this.#stream = stream;
		this.#piNames = piNames;
	}

	/** Takes the turn's next event. */
	translate(event: AnthropicStreamEvent): void {
		switch (event.type) {
			case "message_start":
				if (event.message.id) this.#answer.responseId = event.message.id;
				if (event.message.model && event.message.model !== this.#model.id) {
					this.#answer.responseModel = event.message.model;
				}
				this.#countUsage(event.message.usage);
				break;
			case "content_block_start": {
				const block = this.#answerBlockOf(event.content_block);
				if (block !== undefined) this.#positions.set(event.index, this.#startBlock(block));
				break;
			}
			case "content_block_delta":
				this.#extendBlock(event.index, event.delta);
				break;
			case "content_block_stop": {
				const position = this.#positions.get(event.index);
				if (position !== undefined) this.#endBlock(position);
				break;
			}
			case "message_delta":
				if (event.delta.stop_reason) this.#stop(event.delta.stop_reason);
				this.#countUsage(event.usage);
				break;
		}
	}

	/** Ends the answer with the whole `message`. Throws when the streamed one differs from it. */
	finish(message: NativeMessage, usage: NativeUsage, systemMessages: SentSystemMessages | undefined): void {
		const whole = message.content.flatMap((block) => this.#answerBlockOf(block) ?? []);
		if (this.#answer.content.length === 0) this.#emitWhole(whole);
		else if (!isSameAnswer(this.#answer.content, whole)) {
			throw new Error("Claude Code final response differs from its incremental stream");
		}
		if (message.id) this.#answer.responseId = message.id;
		this.#countUsage(usage);
		this.#stop(message.stop_reason);
		this.#answer.diagnostics = [
			...(this.#answer.diagnostics ?? []),
			replayCarrierDiagnostic(message, this.#answer, systemMessages),
		];
	}

	#stop(reason: string | null | undefined): void {
		const { stopReason, errorMessage } = stopReasonOf(reason);
		this.#answer.stopReason = stopReason;
		// Never set to `undefined`: Chord sends no state with such a field, and Pi shows an answer live.
		if (reason) this.#answer.rawStopReason = reason;
		if (errorMessage !== undefined) this.#answer.errorMessage = errorMessage;
	}

	/** Takes the counts `usage` has; the others stay. */
	#countUsage(usage: Partial<NativeUsage> | undefined): void {
		if (usage === undefined) return;
		const counted = this.#answer.usage;
		counted.input = usage.input_tokens ?? counted.input;
		counted.output = usage.output_tokens ?? counted.output;
		counted.cacheRead = usage.cache_read_input_tokens ?? counted.cacheRead;
		counted.cacheWrite = usage.cache_creation_input_tokens ?? counted.cacheWrite;
		const hourWrite = usage.cache_creation?.ephemeral_1h_input_tokens;
		if (typeof hourWrite === "number") counted.cacheWrite1h = hourWrite;
		const thinking = usage.output_tokens_details?.thinking_tokens;
		if (typeof thinking === "number") counted.reasoning = thinking;
		counted.totalTokens = counted.input + counted.output + counted.cacheRead + counted.cacheWrite;
		calculateCost(this.#model, counted);
	}

	/** Anthropic's `block` as pi-ai has it; `undefined` for a kind pi-ai has none of. */
	#answerBlockOf(block: NativeContentBlock): AnswerBlock | undefined {
		switch (block.type) {
			case "text":
				return { type: "text", text: block.text ?? "" };
			case "thinking":
				return { type: "thinking", thinking: block.thinking ?? "", thinkingSignature: block.signature ?? "" };
			case "redacted_thinking":
				return {
					type: "thinking",
					thinking: "[Reasoning redacted]",
					thinkingSignature: block.data,
					redacted: true,
				};
			case "tool_use": {
				// Parsed JSON: a JSON object, as pi-ai's arguments are.
				const input = (block.input ?? {}) as ToolCall["arguments"];
				return { type: "toolCall", id: block.id, name: piToolName(block.name, this.#piNames), arguments: input };
			}
			default:
				return undefined;
		}
	}

	/** Adds `block` to the answer; its place there. */
	#startBlock(block: AnswerBlock): number {
		const contentIndex = this.#answer.content.push(block) - 1;
		const type = block.type === "toolCall" ? "toolcall_start" : (`${block.type}_start` as const);
		this.#stream.push({ type, contentIndex, partial: this.#answer });
		return contentIndex;
	}

	#extendBlock(
		nativeIndex: number,
		delta: Extract<AnthropicStreamEvent, { type: "content_block_delta" }>["delta"],
	): void {
		const contentIndex = this.#positions.get(nativeIndex);
		const block = contentIndex === undefined ? undefined : this.#answer.content[contentIndex];
		if (contentIndex === undefined || block === undefined) return;
		const partial = this.#answer;
		if (delta.type === "text_delta" && block.type === "text") {
			block.text += delta.text;
			this.#stream.push({ type: "text_delta", contentIndex, delta: delta.text, partial });
		} else if (delta.type === "thinking_delta" && block.type === "thinking") {
			block.thinking += delta.thinking;
			this.#stream.push({ type: "thinking_delta", contentIndex, delta: delta.thinking, partial });
		} else if (delta.type === "signature_delta" && block.type === "thinking") {
			block.thinkingSignature = (block.thinkingSignature ?? "") + delta.signature;
		} else if (delta.type === "input_json_delta" && block.type === "toolCall") {
			const json = (this.#argumentsJson.get(contentIndex) ?? "") + delta.partial_json;
			this.#argumentsJson.set(contentIndex, json);
			block.arguments = parsedArguments(json, block.arguments);
			this.#stream.push({ type: "toolcall_delta", contentIndex, delta: delta.partial_json, partial });
		}
	}

	#endBlock(contentIndex: number): void {
		const block = this.#answer.content[contentIndex];
		const json = this.#argumentsJson.get(contentIndex);
		const partial = this.#answer;
		switch (block?.type) {
			case "text":
				this.#stream.push({ type: "text_end", contentIndex, content: block.text, partial });
				break;
			case "thinking":
				this.#stream.push({ type: "thinking_end", contentIndex, content: block.thinking, partial });
				break;
			case "toolCall":
				// Malformed or cut-off arguments are `{}` with an `argumentsError`, which Pi tells the model.
				if (json !== undefined) Object.assign(block, parseToolCallArguments(json));
				this.#stream.push({ type: "toolcall_end", contentIndex, toolCall: block, partial });
				break;
		}
	}

	/** Tells an answer that came without a stream as one: each block started, given whole and ended. */
	#emitWhole(content: AssistantMessage["content"]): void {
		const partial = this.#answer;
		for (const block of content) {
			const contentIndex = this.#startBlock(block);
			if (block.type === "text" && block.text) {
				this.#stream.push({ type: "text_delta", contentIndex, delta: block.text, partial });
			} else if (block.type === "thinking" && block.thinking && !block.redacted) {
				this.#stream.push({ type: "thinking_delta", contentIndex, delta: block.thinking, partial });
			} else if (block.type === "toolCall") {
				const json = JSON.stringify(block.arguments);
				this.#stream.push({ type: "toolcall_delta", contentIndex, delta: json, partial });
			}
			this.#endBlock(contentIndex);
		}
	}
}

/** Anthropic's stop `reason` as pi-ai's, with an error's text. */
function stopReasonOf(reason: string | null | undefined): { stopReason: StopReason; errorMessage?: string } {
	switch (reason) {
		case "end_turn":
		case "pause_turn":
		case "stop_sequence":
			return { stopReason: "stop" };
		case "max_tokens":
		case "model_context_window_exceeded":
			return { stopReason: "length" };
		case "tool_use":
			return { stopReason: "toolUse" };
		case "refusal":
			return { stopReason: "error", errorMessage: "The model refused to complete the request" };
		case "sensitive":
			return { stopReason: "error", errorMessage: "Provider stopped with: sensitive" };
		default:
			return { stopReason: "error", errorMessage: `Unhandled Claude Code stop reason: ${reason ?? "missing"}` };
	}
}

/** A tool call's arguments from the JSON that came so far; `before` while that is no whole object. */
function parsedArguments(json: string, before: ToolCall["arguments"]): ToolCall["arguments"] {
	try {
		const parsed: unknown = JSON.parse(json);
		// Parsed JSON that is an object.
		if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) return parsed as typeof before;
	} catch {
		// Cut off in the middle: more is on its way.
	}
	return before;
}

/** Whether two forms of one answer say, think and call the same. */
function isSameAnswer(streamed: AssistantMessage["content"], whole: AssistantMessage["content"]): boolean {
	return streamed.length === whole.length && streamed.every((block, index) => isSameBlock(block, whole[index]!));
}

function isSameBlock(streamed: AnswerBlock, whole: AnswerBlock): boolean {
	switch (streamed.type) {
		case "text":
			return whole.type === "text" && streamed.text === whole.text;
		case "thinking":
			return (
				whole.type === "thinking" &&
				streamed.thinking === whole.thinking &&
				(streamed.thinkingSignature ?? "") === (whole.thinkingSignature ?? "") &&
				(streamed.redacted === true) === (whole.redacted === true)
			);
		case "toolCall":
			return (
				whole.type === "toolCall" &&
				streamed.id === whole.id &&
				streamed.name === whole.name &&
				isDeepStrictEqual(streamed.arguments, whole.arguments)
			);
	}
}
