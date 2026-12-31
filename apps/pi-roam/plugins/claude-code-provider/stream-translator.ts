// Anthropic's stream events as pi-ai's: one translator builds one answer of Pi's, block by block, tells its stream each
// step, and at the end checks what it built against the whole answer the relay captured.

import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	calculateCost,
	type Model,
	type StopReason,
	type ToolCall,
} from "@earendil-works/pi-roam/v1/worker";
import { piToolName } from "./claude-tools.ts";
import { replayCarrierDiagnostic, type SentSystemMessages } from "./conversation-replay.ts";
import type { AnthropicStreamEvent, NativeContentBlock, NativeMessage, NativeUsage } from "./native-protocol.ts";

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

/** What two forms of one answer must agree on. */
function comparableAnswer(content: AssistantMessage["content"]): string {
	return JSON.stringify(
		content.map((block) => {
			switch (block.type) {
				case "text":
					return [block.type, block.text];
				case "thinking":
					return [block.type, block.thinking, block.thinkingSignature ?? "", block.redacted === true];
				default:
					return [block.type, block.id, block.name, block.arguments];
			}
		}),
	);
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
		else if (comparableAnswer(this.#answer.content) !== comparableAnswer(whole)) {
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
		const partial = this.#answer;
		switch (block?.type) {
			case "text":
				this.#stream.push({ type: "text_end", contentIndex, content: block.text, partial });
				break;
			case "thinking":
				this.#stream.push({ type: "thinking_end", contentIndex, content: block.thinking, partial });
				break;
			case "toolCall":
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
