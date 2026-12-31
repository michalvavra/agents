// agy's updates and token counts, read from what it sends: pure.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readAcpUpdate, readPromptUsage } from "../acp-updates.ts";

describe("an ACP update", () => {
	it("reads text, thoughts and usage, and nothing else", () => {
		const chunk = (sessionUpdate: string, content: unknown) => readAcpUpdate({ sessionUpdate, content });
		assert.deepEqual(chunk("agent_message_chunk", { type: "text", text: "a" }), { kind: "text", delta: "a" });
		assert.deepEqual(chunk("agent_thought_chunk", { type: "text", text: "b" }), { kind: "thought", delta: "b" });
		assert.equal(chunk("agent_message_chunk", { type: "image" }), undefined);
		assert.equal(chunk("user_message_chunk", { type: "text", text: "c" }), undefined);
		assert.equal(readAcpUpdate(null), undefined);
		assert.deepEqual(readAcpUpdate({ sessionUpdate: "usage_update", used: 5 }), {
			kind: "usage",
			contextTokens: 5,
			turn: undefined,
		});
		assert.equal(readAcpUpdate({ sessionUpdate: "usage_update", used: 0 }), undefined);
	});

	it("reads token counts under every name they go by", () => {
		const usage = {
			inputTokens: 1,
			outputTokens: 2,
			reasoningTokens: 3,
			cacheReadTokens: 4,
			cacheWriteTokens: 5,
			totalTokens: 6,
		};
		assert.deepEqual(readPromptUsage(usage), usage);
		const { reasoningTokens: _r, cacheReadTokens: _cr, cacheWriteTokens: _cw, ...rest } = usage;
		assert.deepEqual(
			readPromptUsage({ ...rest, thoughtTokens: 3, cachedReadTokens: 4, cachedWriteTokens: 5 }),
			usage,
		);
		assert.deepEqual(
			readPromptUsage({
				input_tokens: 1,
				output_tokens: 2,
				thinking_tokens: 3,
				cache_read_input_tokens: 4,
				cache_write_input_tokens: 5,
				total_tokens: 6,
			}),
			usage,
		);
		assert.equal(readPromptUsage({ inputTokens: -1, cacheReadTokens: 4 }), undefined);
	});
});
