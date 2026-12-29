import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarOf } from "../calendar.ts";
import { type Answer, sessionStats } from "../session-stats.ts";

const now = new Date(2026, 11, 29, 18);
const answer = (session: string, model: string, at: Date, value: number, provider = "claude-code"): Answer => ({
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

test("sums ranges, breakdowns and days", () => {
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

test("the calendar is 90 days in weeks from Monday, ending today", () => {
	const { cells, months, weeks } = calendarOf("2026-12-29", []);
	assert.equal(cells.length, 90);
	assert.deepEqual([cells[0]?.day, cells[0]?.weekday, cells[0]?.week], ["2026-10-01", 3, 0]);
	assert.deepEqual([cells.at(-1)?.day, cells.at(-1)?.weekday, cells.at(-1)?.week], ["2026-12-29", 1, 13]);
	assert.equal(weeks, 14);
	assert.deepEqual(
		months.map(({ day }) => day),
		["2026-10-01", "2026-11-01", "2026-12-01"],
	);
});

test("a provider lists its models, and a model the providers it was used through", () => {
	const at = new Date(2026, 11, 29, 9);
	const stats = sessionStats(
		[
			answer("one", "opus", at, 2),
			answer("one", "opus", at, 1),
			answer("one", "fable", at, 1),
			answer("two", "opus", at, 1, "radius"),
			answer("two", "opus", at, 0, "antigravity"),
		],
		[],
		now,
	);
	const groups = (all: { key: string; answers: number; parts: { key: string; answers: number }[] }[] = []) =>
		all.map(({ key, answers, parts }) => [key, answers, parts.map((part) => `${part.key} ${part.answers}`)]);
	assert.deepEqual(groups(stats.ranges[0]?.providers)[0], ["claude-code", 3, ["opus 2", "fable 1"]]);
	assert.deepEqual(groups(stats.ranges[0]?.models)[0], ["opus", 4, ["claude-code 2", "radius 1", "antigravity 1"]]);
	assert.equal(stats.days[0]?.provider, "claude-code");
	const { paid, covered, unpriced } = stats.ranges[0]?.total ?? {};
	assert.deepEqual([paid, covered, unpriced], [1, 4, 1], "what was paid stands apart");
});
