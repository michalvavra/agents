// Families read from model ids. Pure.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { modelFamiliesOf, modelFamilyOf } from "../model-names.ts";

describe("a model's family", () => {
	it("is its name's first word, whichever provider offers it and however new it is", () => {
		const keys = {
			"claude-opus-5-5": "claude",
			"~anthropic/claude-opus-latest": "claude",
			"deepseek-v4.1-flash": "deepseek",
			"deepseek/deepseek-v9": "deepseek",
			"gemini-pro-orchestrator": "gemini",
			"qwen3-coder": "qwen",
			"meta-llama/llama-4": "llama",
			"o3-mini": "gpt",
			"chatgpt-4o-latest": "gpt",
			"GPT-6": "gpt",
			"recursive/flint": "flint",
			"4d-model": "4d-model",
		};
		assert.deepEqual(Object.fromEntries(Object.keys(keys).map((id) => [id, modelFamilyOf(id).key])), keys);
	});

	it("has a name, and is listed once", () => {
		const ids = ["gpt-6-sol", "deepseek-v4", "gpt-6-luna", "kimi-k3"];
		assert.deepEqual(
			modelFamiliesOf(ids).map(({ label }) => label),
			["DeepSeek", "GPT", "Kimi"],
		);
	});
});
