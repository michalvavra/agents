// The breakdown table's lines: their order, their names, and which of them open.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { breakdownLines, type UsageBreakdown, type UsageMetric } from "../breakdown-lines.ts";
import type { StatRange, StatRow } from "../contract.ts";
import { messages } from "../messages.ts";
import { providerLooks } from "../provider-colors.ts";

const row = (key: string, answers: number, tokens = answers): StatRow => ({
	key,
	sessions: 1,
	answers,
	tokens,
	cached: 0,
	paid: 0,
	covered: 0,
	unpriced: 0,
});
const { key: _key, ...total } = row("", 10);

const RANGE: StatRange = {
	days: 7,
	total,
	providers: [
		{ ...row("acme", 6, 10), parts: [row("opus", 5, 1), row("fable", 1, 9)] },
		{ ...row("radius", 4, 90), parts: [row("opus", 4, 90)] },
	],
	models: [
		{ ...row("opus", 9), parts: [row("acme", 5), row("radius", 4)] },
		{ ...row("fable", 1), parts: [row("acme", 1)] },
	],
	folders: [row("~/code", 8), row("", 2)],
	weekdays: [row("0", 1), row("6", 9)],
	times: [row("morning", 1), row("late", 9)],
};

/** The lines by `by` as "name count", each with what it opens to. */
function shown(by: UsageBreakdown, metric: UsageMetric = "answers", range = RANGE) {
	const providers = providerLooks([{ id: "acme", title: "Acme" }], [RANGE]);
	const text = ({ name, row }: { readonly name: string; readonly row: StatRow }) => `${name} ${row[metric]}`;
	return breakdownLines(range, by, { metric, providers, t: messages, locale: "en" }).map((line) => ({
		line: text(line),
		...(line.color === undefined ? {} : { color: line.color }),
		...(line.aside === undefined ? {} : { aside: line.aside }),
		parts: line.parts.map(text),
	}));
}

describe("breakdown lines", () => {
	it("open a provider to its models, by title and in its colour", () => {
		assert.deepEqual(shown("provider"), [
			{ line: "Acme 6", color: "var(--usage-color-1)", parts: ["opus 5", "fable 1"] },
			{ line: "radius 4", color: "var(--usage-color-2)", parts: ["opus 4"] },
		]);
	});

	it("rank lines and their parts by what is counted, the colours staying", () => {
		assert.deepEqual(shown("provider", "tokens"), [
			{ line: "radius 90", color: "var(--usage-color-2)", parts: ["opus 90"] },
			{ line: "Acme 10", color: "var(--usage-color-1)", parts: ["fable 9", "opus 1"] },
		]);
	});

	it("open a model only when several providers ran it, and name the only one beside it", () => {
		assert.deepEqual(shown("model"), [
			{ line: "opus 9", aside: "2 providers", parts: ["Acme 5", "radius 4"] },
			{ line: "fable 1", aside: "Acme", parts: [] },
		]);
	});

	it("name sessions without a folder, and show the ten most used folders", () => {
		assert.deepEqual(shown("folder"), [
			{ line: "~/code 8", parts: [] },
			{ line: "No folder 2", parts: [] },
		]);
		const many = Array.from({ length: 12 }, (_, index) => row(`~/${index}`, index));
		const lines = shown("folder", "answers", { ...RANGE, folders: many }).map(({ line }) => line);
		assert.deepEqual([lines.length, lines[0], lines.at(-1)], [10, "~/11 11", "~/2 2"]);
	});

	it("keep weekdays and times in their own order, however little they were used", () => {
		assert.deepEqual(
			[...shown("weekday"), ...shown("time")].map(({ line }) => line),
			["Monday 1", "Sunday 9", "Morning (6–11) 1", "Late (22–23) 9"],
		);
	});
});

describe("provider looks", () => {
	it("give six providers a colour of their own and the rest one together", () => {
		const providers = Array.from({ length: 7 }, (_, index) => ({ ...row(`p${index}`, 9 - index), parts: [] }));
		const { colorOf, nameOf } = providerLooks([], [RANGE, { ...RANGE, providers }]);
		assert.deepEqual(["p0", "p5", "p6", "gone"].map(colorOf), [
			"var(--usage-color-1)",
			"var(--usage-color-6)",
			"var(--usage-color-other)",
			"var(--usage-color-other)",
		]);
		assert.equal(nameOf("p0"), "p0");
	});
});
