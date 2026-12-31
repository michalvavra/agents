// The shapes Claude Code and Anthropic's Messages API exchange, as far as the transport reads them: the frames written
// to Claude Code, the events it prints, the API's stream events, and the request it sends through the relay. They
// describe what the official CLI produces; fields they don't name pass through.

import type { ClaudeRateLimit } from "./claude-billing.ts";

/** Token counts as Anthropic reports them. */
export type NativeUsage = {
	input_tokens: number;
	output_tokens: number;
	cache_read_input_tokens?: number;
	cache_creation_input_tokens?: number;
	cache_creation?: { ephemeral_1h_input_tokens?: number; [key: string]: unknown };
	output_tokens_details?: { thinking_tokens?: number; [key: string]: unknown };
	[key: string]: unknown;
};

/** A block of an assistant message. */
export type NativeContentBlock =
	| { type: "text"; text: string; [key: string]: unknown }
	| { type: "thinking"; thinking: string; signature?: string; [key: string]: unknown }
	| { type: "redacted_thinking"; data: string; [key: string]: unknown }
	| { type: "tool_use"; id: string; name: string; input: Record<string, unknown>; [key: string]: unknown };

/** An assistant message. */
export type NativeMessage = {
	id?: string;
	model?: string;
	role: "assistant";
	content: NativeContentBlock[];
	usage?: NativeUsage;
	stop_reason?: string | null;
	stop_sequence?: string | null;
	[key: string]: unknown;
};

/** A message of the history as Claude Code reads it from its input. */
export type NativeFrame = {
	type: "user" | "assistant";
	message: {
		role: "user" | "assistant";
		content: unknown[];
		/** The model that answered; replay only. */
		model?: string;
	};
	/** `false`: history, which asks for no answer. */
	shouldQuery?: false;
};

/** Claude Code's end of a turn. */
export type NativeResult = {
	type: "result";
	subtype?: string;
	is_error?: boolean;
	num_turns?: number;
	usage?: NativeUsage;
	/** The frames it answers, by the ids they were written with. */
	user_message_uuids?: unknown;
	[key: string]: unknown;
};

/** An event of Anthropic's message stream. */
export type AnthropicStreamEvent =
	| { type: "message_start"; message: NativeMessage }
	| { type: "content_block_start"; index: number; content_block: NativeContentBlock }
	| {
			type: "content_block_delta";
			index: number;
			delta:
				| { type: "text_delta"; text: string }
				| { type: "thinking_delta"; thinking: string }
				| { type: "signature_delta"; signature: string }
				| { type: "input_json_delta"; partial_json: string };
	  }
	| { type: "content_block_stop"; index: number }
	| {
			type: "message_delta";
			delta: { stop_reason?: string | null; stop_sequence?: string | null; [key: string]: unknown };
			usage?: Partial<NativeUsage>;
	  }
	| { type: "message_stop" }
	| { type: "error"; error?: { type?: string; message?: string } };

/** A line Claude Code prints. */
export type NativeOutputEvent =
	| { type: "assistant"; message: NativeMessage; error?: unknown }
	| NativeResult
	| { type: "stream_event"; event: AnthropicStreamEvent }
	| { type: "rate_limit_event"; rate_limit_info?: ClaudeRateLimit }
	| { type: "control_response"; response: Record<string, unknown> };

/** A content block of any message, its fields unknown until read. */
export type WireBlock = Record<string, unknown>;

/** A message of the request Claude Code sends to Anthropic. */
export type WireMessage = {
	role?: string;
	content?: unknown;
	/** On a system message: the effort of the answers from here on, over the request's own. */
	output_config?: { effort?: string };
};

/** Whether `value` is a content block, not a bare string or nothing. */
export function isWireBlock(value: unknown): value is WireBlock {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
