// The answer Anthropic streams, put together as it passes through the relay: the source of truth for a turn, since
// Claude Code may report a boundary or an error of its own after a complete answer.

import type { AnthropicStreamEvent, NativeMessage } from "./native-protocol.ts";

/** The text of each server-sent event's `data` in a stream, and whatever has not ended yet. */
function splitSseFrames(text: string): { readonly frames: string[]; readonly rest: string } {
	const parts = text.split(/\r?\n\r?\n/u);
	const rest = parts.pop() ?? "";
	const frames = parts.map((frame) =>
		frame
			.split(/\r?\n/u)
			.filter((line) => line.startsWith("data:"))
			.map((line) => line.slice(5).trimStart())
			.join("\n"),
	);
	return { frames, rest };
}

/** Reads Anthropic's event stream into a message, handing each event on as it comes. */
export class AnthropicCapture {
	/** The answer so far. */
	message: NativeMessage | undefined;
	/** The stream ended the way a whole answer does. */
	complete = false;
	/** An error sent within a successful (HTTP 200) stream. */
	error: { readonly type: string | undefined; readonly text: string } | undefined;
	readonly #onEvent: ((event: AnthropicStreamEvent) => void) | undefined;
	readonly #decoder = new TextDecoder();
	/** Tool calls' arguments as far as they came, by content index. */
	readonly #partialInputs = new Map<number, string>();
	#pending = "";

	/** Tells `onEvent` each event, after it is applied. */
	constructor(onEvent?: (event: AnthropicStreamEvent) => void) {
		this.#onEvent = onEvent;
	}

	/** Reads the next bytes. Throws for an event that is no JSON. */
	feed(chunk: Uint8Array): void {
		this.#read(this.#decoder.decode(chunk, { stream: true }));
	}

	/** Reads what the decoder still holds at the stream's end. */
	finish(): void {
		this.#read(this.#decoder.decode());
	}

	#read(text: string): void {
		const { frames, rest } = splitSseFrames(this.#pending + text);
		this.#pending = rest;
		for (const data of frames) {
			if (data === "" || data === "[DONE]") continue;
			// Anthropic's API, over HTTPS: its events are taken as documented.
			const event = JSON.parse(data) as AnthropicStreamEvent;
			this.#apply(event);
			this.#onEvent?.(event);
		}
	}

	#apply(event: AnthropicStreamEvent): void {
		switch (event.type) {
			case "message_start":
				this.message = structuredClone(event.message);
				break;
			case "content_block_start":
				if (this.message) this.message.content[event.index] = structuredClone(event.content_block);
				break;
			case "content_block_delta":
				this.#applyDelta(event.index, event.delta);
				break;
			case "content_block_stop":
				this.#endBlock(event.index);
				break;
			case "message_delta":
				if (this.message === undefined) break;
				Object.assign(this.message, event.delta);
				// The delta has only the counts that changed; the start had the others.
				if (event.usage) this.message.usage = { ...this.message.usage, ...event.usage } as NativeMessage["usage"];
				break;
			case "message_stop":
				this.complete = !!this.message?.stop_reason && this.#partialInputs.size === 0;
				break;
			case "error": {
				const { type, message } = event.error ?? {};
				this.error = { type, text: [type, message].filter(Boolean).join(": ") || "unknown stream error" };
				break;
			}
		}
	}

	#applyDelta(index: number, delta: Extract<AnthropicStreamEvent, { type: "content_block_delta" }>["delta"]): void {
		const block = this.message?.content[index];
		if (block === undefined) return;
		if (delta.type === "text_delta" && block.type === "text") block.text += delta.text;
		else if (delta.type === "thinking_delta" && block.type === "thinking") block.thinking += delta.thinking;
		else if (delta.type === "signature_delta" && block.type === "thinking") {
			block.signature = (block.signature ?? "") + delta.signature;
		} else if (delta.type === "input_json_delta" && block.type === "tool_use") {
			this.#partialInputs.set(index, (this.#partialInputs.get(index) ?? "") + delta.partial_json);
		}
	}

	#endBlock(index: number): void {
		const block = this.message?.content[index];
		const raw = this.#partialInputs.get(index);
		if (block?.type !== "tool_use" || raw === undefined) return;
		// Anthropic streams a tool call's input as one JSON object.
		block.input = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
		this.#partialInputs.delete(index);
	}
}
