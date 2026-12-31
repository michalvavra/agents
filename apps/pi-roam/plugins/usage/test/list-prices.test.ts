// The makers' price lists Pi Roam ships, for answers that came without a price.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadListPrices } from "../list-prices.server.ts";

describe("list prices", () => {
	it("prices a model at its maker's rates, and none it doesn't know", async () => {
		const priceOf = await loadListPrices();
		const use = { input: 1000, output: 1000, cacheRead: 1000, cacheWrite: 0, cacheWrite1h: 0 };
		/** The price of `use` at these dollars per million tokens. */
		const at = (input: number, output: number, cached: number) => (input + output + cached) / 1000;
		const near = (model: string, price: number) => assert.ok(Math.abs(priceOf(model, use) - price) < 1e-9, model);
		near("gemini-4-neon", at(3, 15, 0.15));
		near("gemini-helium", at(1.5, 7.5, 0.075));
		near("claude-sonnet-5-5", at(2, 10, 0.1));
		assert.equal(priceOf("gemini-pro-orchestrator", use), 0);
	});
});
