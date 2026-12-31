// What a check tells of the CLI, and what it leaves out of errors: a stand-in `agy` in each of its states.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkAgyCli } from "../agy-check.ts";
import { readAgyUsage } from "../agy-usage.ts";
import { FAKE_AGY } from "./agy-test-run.ts";

const env = (mode = "") => ({ ...process.env, PI_ANTIGRAVITY_COMMAND: FAKE_AGY, FAKE_AGY: mode });
const known = { command: FAKE_AGY, version: "9.9.9" };

describe("a check of the CLI", () => {
	it("tells a ready CLI, a logged-out one, a failing one and a missing one apart", async () => {
		assert.deepEqual(await checkAgyCli({ env: env() }), {
			...known,
			kind: "listed",
			account: "ann@example.com",
			plan: "Google AI Pro",
			models: [
				{ id: "gemini-x", name: "Gemini X", levels: ["low", "high"] },
				{ id: "solo", name: "Solo (Beta)", levels: [] },
			],
		});
		assert.deepEqual(await checkAgyCli({ env: env("logged-out") }), { ...known, kind: "loggedOut" });
		assert.deepEqual(await checkAgyCli({ env: env("broken") }), {
			...known,
			kind: "failed",
			account: "ann@example.com",
			detail: "network down",
		});
		assert.deepEqual(await checkAgyCli({ env: { PI_ANTIGRAVITY_COMMAND: "/nowhere/agy" } }), { kind: "missing" });
	});

	it("fails past its deadline, and rejects only for its caller's signal", async () => {
		const late = await checkAgyCli({ env: env("models-hang"), deadlineMs: 1 });
		assert.deepEqual(
			[late.kind, "detail" in late && late.detail],
			["failed", "The Antigravity CLI didn't answer in time."],
		);
		await assert.rejects(checkAgyCli({ env: env(), signal: AbortSignal.abort() }), { name: "AbortError" });
	});
});

describe("a usage reading", () => {
	it("gives the windows with the account and its plan", async () => {
		assert.deepEqual(await readAgyUsage(env()), {
			account: "ann@example.com",
			plan: "Google AI Pro",
			windows: [
				{
					id: "Gemini:gemini-weekly",
					name: "Gemini",
					group: "gemini",
					period: "7d",
					usedPercent: 25,
					windowMs: 604_800_000,
				},
			],
		});
	});

	it("leaves out an account and a plan agy doesn't name", async () => {
		assert.deepEqual(Object.keys(await readAgyUsage(env("nameless"))), ["windows"]);
	});

	it("fails with agy's own words, without its secrets", async () => {
		await assert.rejects(readAgyUsage(env("broken")), /^Error: access_token=<redacted> network down$/);
		await assert.rejects(readAgyUsage({ PI_ANTIGRAVITY_COMMAND: "/nowhere/agy" }), /was not found/);
	});
});
