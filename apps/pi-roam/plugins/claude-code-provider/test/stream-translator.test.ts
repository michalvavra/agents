// Anthropic's events as pi-ai's answer: built block by block, counted, and checked against the whole answer. Pure.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { fallbackClaudeModels } from "../claude-models.ts";
import type { AnthropicStreamEvent, NativeContentBlock, NativeMessage } from "../native-protocol.ts";
import { emptyAnswer, StreamTranslator } from "../stream-translator.ts";
import { ANTHROPIC_MODELS } from "./claude-fixture.ts";

const MODEL = fallbackClaudeModels(ANTHROPIC_MODELS)[0]!;
const USAGE = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 };

const whole = (content: NativeContentBlock[], stop_reason = "end_turn"): NativeMessage => ({
	id: "m1",
	role: "assistant",
	content,
	stop_reason,
});

/** Runs `events`, then the end with `message`; the answer and the types of the events told. */
async function translate(events: AnthropicStreamEvent[], message: NativeMessage) {
	const stream = createAssistantMessageEventStream();
	const answer = emptyAnswer(MODEL);
	const translator = new StreamTranslator(MODEL, answer, stream, new Map());
	for (const event of events) translator.translate(event);
	translator.finish(message, USAGE, undefined);
	stream.push({ type: "done", reason: "stop", message: answer });
	const told: string[] = [];
	for await (const { type } of stream) told.push(type);
	return { answer, told };
}

const THINKING_AND_TEXT: AnthropicStreamEvent[] = [
	{ type: "message_start", message: { id: "m1", model: "claude-opus-5-6", role: "assistant", content: [] } },
	{ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
	{ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hm" } },
	{ type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "signed" } },
	{ type: "content_block_stop", index: 0 },
	{ type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
	{ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "ok" } },
	{ type: "content_block_stop", index: 1 },
];
const THINKING_BLOCK: NativeContentBlock = { type: "thinking", thinking: "hm", signature: "signed" };

describe("the stream translator", () => {
	it("builds the streamed answer with its signature, model and counted usage", async () => {
		const { answer, told } = await translate(
			THINKING_AND_TEXT,
			whole([THINKING_BLOCK, { type: "text", text: "ok" }]),
		);
		assert.deepEqual(answer.content, [
			{ type: "thinking", thinking: "hm", thinkingSignature: "signed" },
			{ type: "text", text: "ok" },
		]);
		assert.deepEqual(
			[answer.stopReason, answer.rawStopReason, answer.responseId, answer.responseModel],
			["stop", "end_turn", "m1", "claude-opus-5-6"],
		);
		const { input, output, cacheRead, cacheWrite, totalTokens, cost } = answer.usage;
		assert.deepEqual([input, output, cacheRead, cacheWrite, totalTokens], [10, 5, 100, 20, 135]);
		assert.ok(cost.total > 0);
		assert.deepEqual(told, [
			"thinking_start",
			"thinking_delta",
			"thinking_end",
			"text_start",
			"text_delta",
			"text_end",
			"done",
		]);
	});

	it("tells an answer that came whole as a stream, its redacted thinking without a delta", async () => {
		const { answer, told } = await translate(
			[],
			whole([
				{ type: "redacted_thinking", data: "opaque" },
				{ type: "text", text: "ok" },
			]),
		);
		const redacted = { thinking: "[Reasoning redacted]", thinkingSignature: "opaque", redacted: true };
		assert.deepEqual(answer.content, [
			{ type: "thinking", ...redacted },
			{ type: "text", text: "ok" },
		]);
		assert.deepEqual(told, ["thinking_start", "thinking_end", "text_start", "text_delta", "text_end", "done"]);
	});

	it("refuses an answer that differs from its stream", async () => {
		const other = whole([THINKING_BLOCK, { type: "text", text: "other" }]);
		await assert.rejects(translate(THINKING_AND_TEXT, other), {
			message: "Claude Code final response differs from its incremental stream",
		});
	});

	for (const [reason, stopReason, errorMessage] of [
		["max_tokens", "length", undefined],
		["refusal", "error", "The model refused to complete the request"],
		["new_reason", "error", "Unhandled Claude Code stop reason: new_reason"],
	] as const) {
		it(`takes the stop reason ${reason} for ${stopReason}`, async () => {
			const { answer } = await translate([], whole([{ type: "text", text: "ok" }], reason));
			assert.deepEqual([answer.stopReason, answer.errorMessage], [stopReason, errorMessage]);
		});
	}
});
