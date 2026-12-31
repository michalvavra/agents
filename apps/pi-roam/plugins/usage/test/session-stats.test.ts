// What is counted of the sessions' answers.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { StatGroup } from "../contract.ts";
import { type SessionAnswer, sessionStats } from "../session-stats.ts";

const now = new Date(2026, 11, 29, 18);
const answer = (session: string, model: string, at: Date, value: number, provider = "claude-code"): SessionAnswer => ({
	session,
	folder: "~/a",
	provider,
	model,
	at: at.getTime(),
	tokens: 100,
	cached: 90,
	value,
	covered: provider !== "radius",
});

describe("session stats", () => {
	it("sum ranges, breakdowns and days", () => {
		const stats = sessionStats(
			[
				answer("one", "opus", new Date(2026, 11, 29, 9), 2),
				answer("one", "opus", new Date(2026, 11, 29, 23), 1),
				answer("two", "neon", new Date(2026, 11, 23, 0), 0),
				answer("three", "neon", new Date(2026, 11, 22, 23, 59), 0),
				answer("old", "neon", new Date(2026, 5, 1), 0),
			],
			[],
			now,
		);
		const [week, month, all] = stats.ranges;
		assert.deepEqual(week?.total, {
			sessions: 2,
			answers: 3,
			tokens: 300,
			cached: 270,
			paid: 0,
			covered: 3,
			unpriced: 1,
		});
		assert.equal(month?.total.answers, 4);
		assert.equal(all?.total.answers, 4, "older than 90 days is left out");
		assert.deepEqual(
			week?.models.map(({ key, sessions, answers }) => [key, sessions, answers]),
			[
				["opus", 1, 2],
				["neon", 1, 1],
			],
		);
		assert.deepEqual(
			week?.times.map(({ key }) => key),
			["night", "morning", "late"],
		);
		assert.deepEqual(
			week?.weekdays.map(({ key }) => key),
			["1", "2"],
		);
		assert.deepEqual(
			stats.days.map(({ day, model }) => [day, model]),
			[
				["2026-12-22", "neon"],
				["2026-12-23", "neon"],
				["2026-12-29", "opus"],
			],
		);
	});

	it("list a provider's models, and the providers a model was used through", () => {
		const at = new Date(2026, 11, 29, 9);
		const stats = sessionStats(
			[
				answer("one", "opus", at, 2),
				answer("one", "opus", at, 1),
				answer("one", "fable", at, 1),
				answer("two", "opus", at, 1, "radius"),
				answer("two", "opus", at, 0, "acme"),
			],
			[],
			now,
		);
		const groups = (all: readonly StatGroup[] = []) =>
			all.map(({ key, answers, parts }) => [key, answers, parts.map((part) => `${part.key} ${part.answers}`)]);
		assert.deepEqual(groups(stats.ranges[0]?.providers)[0], ["claude-code", 3, ["opus 2", "fable 1"]]);
		assert.deepEqual(groups(stats.ranges[0]?.models)[0], ["opus", 4, ["claude-code 2", "radius 1", "acme 1"]]);
		assert.equal(stats.days[0]?.provider, "claude-code");
		const { paid, covered, unpriced } = stats.ranges[0]?.total ?? {};
		assert.deepEqual([paid, covered, unpriced], [1, 4, 1], "what was paid stands apart");
	});
});
