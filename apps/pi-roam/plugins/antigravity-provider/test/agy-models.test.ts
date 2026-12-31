// The models `agy models` prints, as Pi Roam's definitions: pure.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agyModelDefinition, parseAgyModels } from "../agy-models.ts";

describe("agy's models", () => {
	it("put a model's thinking levels together", () => {
		const models = parseAgyModels(
			"Fetching…\ngemini-x-high\tGemini X (High)\ngemini-x-low\tGemini X (Low)\nsolo\tSolo (Beta)\n",
		);
		assert.deepEqual(models, [
			{ id: "gemini-x", name: "Gemini X", levels: ["low", "high"] },
			{ id: "solo", name: "Solo (Beta)", levels: [] },
		]);
		const [levelled, solo] = models.map(agyModelDefinition);
		assert.deepEqual(levelled?.thinkingLevelMap, {
			off: null,
			minimal: null,
			low: "low",
			medium: null,
			high: "high",
			xhigh: null,
			max: null,
		});
		assert.deepEqual([solo?.reasoning, solo?.thinkingLevelMap], [false, undefined]);
	});
});
