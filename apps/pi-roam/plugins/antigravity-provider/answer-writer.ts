// Writes one stream call's answer as Pi Roam's events: the text and thinking blocks as they grow, the tool calls, the
// usage, and exactly one end.

import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	calculateCost,
	createAssistantMessageEventStream,
	type Model,
	type TextContent,
	type ThinkingContent,
	type ToolCall,
} from "@earendil-works/pi-roam/v1/worker";
import type { AcpPromptUsage } from "./acp-updates.ts";
import { ANTIGRAVITY_PROVIDER_NAME } from "./own.ts";
import type { ParkedCall } from "./tool-bridge.ts";
import { addEstimatedUsage, type TurnUsage } from "./turn-usage.ts";

/** How an answer ends. */
export type AnswerEnd =
	| { readonly kind: "done"; readonly reason: "stop" | "length" | "toolUse" }
	| { readonly kind: "aborted" }
	| { readonly kind: "failed"; readonly message: string };

/** How an answer ends for the reason agy stopped with. */
export function answerEndOf(stopReason: string): AnswerEnd {
	switch (stopReason) {
		case "end_turn":
		case "stop_sequence":
			return { kind: "done", reason: "stop" };
		case "max_tokens":
			return { kind: "done", reason: "length" };
		case "cancelled":
			return { kind: "aborted" };
		case "refusal":
			return { kind: "failed", message: `${ANTIGRAVITY_PROVIDER_NAME} refused to complete the request.` };
		default:
			return { kind: "failed", message: `Unhandled ${ANTIGRAVITY_PROVIDER_NAME} stop reason: ${stopReason}` };
	}
}

/** The answer of one stream call. */
export class AnswerWriter {
	/** What Pi Roam reads. */
	readonly stream: AssistantMessageEventStream = createAssistantMessageEventStream();
	readonly #model: Model<Api>;
	/** The message as it grows: every event carries it. */
	readonly #message: AssistantMessage;
	/** The block under way, always the message's last. */
	#block: TextContent | ThinkingContent | undefined;
	#started = false;
	/** What the prompt under way was answered with, for an estimate. */
	#text = "";
	#thinking = "";

	constructor(model: Model<Api>) {
		this.#model = model;
		this.#message = {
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
			stopReason: "stop",
			timestamp: Date.now(),
		};
	}

	/** The answer as written so far. */
	get message(): AssistantMessage {
		return this.#message;
	}

	/** Whether there is anything but thinking. */
	get answered(): boolean {
		return this.#message.content.some(
			(block) => block.type === "toolCall" || (block.type === "text" && block.text.trim() !== ""),
		);
	}

	/** A new prompt: an estimate counts only what comes from here on. */
	beginPrompt(): void {
		this.#text = "";
		this.#thinking = "";
	}

	/** Drops all that was written: the prompt is asked again from the start. */
	discard(): void {
		this.#message.content.length = 0;
		this.#block = undefined;
		this.beginPrompt();
	}

	/** Adds text to the answer. */
	writeText(delta: string): void {
		const partial = this.#message;
		let block = this.#block;
		if (block?.type !== "text") {
			block = { type: "text", text: "" };
			this.stream.push({ type: "text_start", contentIndex: this.#openBlock(block), partial });
		}
		block.text += delta;
		this.#text += delta;
		this.stream.push({ type: "text_delta", contentIndex: partial.content.length - 1, delta, partial });
	}

	/** Adds thinking to the answer. */
	writeThinking(delta: string): void {
		const partial = this.#message;
		let block = this.#block;
		if (block?.type !== "thinking") {
			block = { type: "thinking", thinking: "" };
			this.stream.push({ type: "thinking_start", contentIndex: this.#openBlock(block), partial });
		}
		block.thinking += delta;
		this.#thinking += delta;
		this.stream.push({ type: "thinking_delta", contentIndex: partial.content.length - 1, delta, partial });
	}

	/** Adds the calls for Pi Roam to run. */
	writeToolCalls(calls: readonly ParkedCall[]): void {
		this.#start();
		this.#closeBlock();
		const partial = this.#message;
		for (const { toolCallId, name, args } of calls) {
			const toolCall: ToolCall = { type: "toolCall", id: toolCallId, name, arguments: args };
			const contentIndex = partial.content.push(toolCall) - 1;
			this.stream.push({ type: "toolcall_start", contentIndex, partial });
			this.stream.push({ type: "toolcall_delta", contentIndex, delta: JSON.stringify(args), partial });
			this.stream.push({ type: "toolcall_end", contentIndex, toolCall, partial });
		}
	}

	/**
	 * Adds what the prompt used since the last call: agy's counts (`final`: the finished turn's), else an estimate, in
	 * which `prompt` is the text agy was sent.
	 */
	addUsage(turn: TurnUsage, { final, prompt = "" }: { final?: AcpPromptUsage; prompt?: string } = {}): void {
		const { usage } = this.#message;
		if (!turn.addTo(usage, final)) {
			addEstimatedUsage(usage, { prompt, text: this.#text, thinking: this.#thinking });
		}
		calculateCost(this.#model, usage);
	}

	/** Ends the answer. Nothing may be written after it. */
	end(end: AnswerEnd): void {
		if (end.kind === "done") this.#start();
		this.#closeBlock();
		const message = this.#message;
		switch (end.kind) {
			case "done":
				message.stopReason = end.reason;
				this.stream.push({ type: "done", reason: end.reason, message });
				break;
			case "aborted":
				message.stopReason = "aborted";
				this.stream.push({ type: "error", reason: "aborted", error: message });
				break;
			case "failed":
				message.stopReason = "error";
				message.errorMessage = end.message;
				this.stream.push({ type: "error", reason: "error", error: message });
				break;
		}
		this.stream.end(message);
	}

	#start(): void {
		if (this.#started) return;
		this.#started = true;
		this.stream.push({ type: "start", partial: this.#message });
	}

	/** Makes `block` the one under way; answers its place. */
	#openBlock(block: TextContent | ThinkingContent): number {
		this.#start();
		this.#closeBlock();
		this.#block = block;
		return this.#message.content.push(block) - 1;
	}

	#closeBlock(): void {
		const block = this.#block;
		if (block === undefined) return;
		this.#block = undefined;
		const partial = this.#message;
		const contentIndex = partial.content.length - 1;
		if (block.type === "text") {
			this.stream.push({ type: "text_end", contentIndex, content: block.text, partial });
		} else {
			this.stream.push({ type: "thinking_end", contentIndex, content: block.thinking, partial });
		}
	}
}
