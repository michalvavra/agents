import assert from "node:assert/strict";
import { test } from "node:test";
import { listPrices } from "../list-prices.server.ts";

const MILLION = 1_000_000;

test("prices Antigravity's models at their makers' rates, and none it doesn't know", async () => {
	const priceOf = await listPrices();
	const use = { input: 1000, output: 1000, cacheRead: 1000, cacheWrite: 0, cacheWrite1h: 0 };
	const at = (input: number, output: number, cached: number) => ((input + output + cached) * 1000) / MILLION;
	const near = (model: string, price: number) => assert.ok(Math.abs(priceOf(model, use) - price) < 1e-9, model);
	near("gemini-4-neon", at(3, 15, 0.15));
	near("gemini-helium", at(1.5, 7.5, 0.075));
	near("claude-sonnet-5-5", at(2, 10, 0.1));
	assert.equal(priceOf("gemini-pro-orchestrator", use), 0);
});
