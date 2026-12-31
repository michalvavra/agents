// The makers' price lists Pi Roam ships, for answers that came without a price.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadListPrices } from "../list-prices.server.ts";

describe("list prices", () => {
	it("prices a model a maker lists, and none it doesn't know", async () => {
		const priceOf = await loadListPrices();
		const use = { input: 1000, output: 1000, cacheRead: 1000, cacheWrite: 0, cacheWrite1h: 0 };
		// Which prices is Pi Roam's to say: they change with its updates. One model of each maker.
		for (const model of ["gemini-4-neon", "claude-sonnet-5-5", "gpt-5.5"]) assert.ok(priceOf(model, use) > 0, model);
		assert.equal(priceOf("gemini-pro-orchestrator", use), 0);
	});
});
