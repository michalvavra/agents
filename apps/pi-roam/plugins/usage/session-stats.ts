// What Pi Roam's sessions used, summed from their answers. Pure: `session-reader.server.ts` reads the answers. Days and
// hours are the server's own.

import type { SessionStats, StatDay, StatGroup, StatProblem, StatRange, StatRow } from "./contract.ts";

/** One answer of a model, as a session's store has it. */
export type Answer = {
	readonly session: string;
	/** Where the session works, `~` for the home folder; `""`: a folder of its own. */
	readonly folder: string;
	/** Pi Roam's name of the provider: "claude-code", "radius". */
	readonly provider: string;
	readonly model: string;
	readonly at: number;
	readonly tokens: number;
	readonly cached: number;
	/** Its price at API rates, in dollars; 0: not known. */
	readonly value: number;
	/** Whether a subscription covers it: `value` is then no real cost. */
	readonly covered: boolean;
};

/** The ranges the page offers; the calendar shows the longest. */
export const RANGES = [7, 30, 90] as const;
const LONGEST = 90;

/** A part of the day by its first hour, in the day's order. */
export const DAY_PARTS = [
	{ key: "night", from: 0 },
	{ key: "morning", from: 6 },
	{ key: "afternoon", from: 12 },
	{ key: "evening", from: 17 },
	{ key: "late", from: 22 },
] as const;

type Sum = Omit<StatRow, "key">;

function sumOf(answers: readonly Answer[]): Sum {
	const sum = { sessions: new Set(answers.map(({ session }) => session)).size, answers: answers.length };
	let tokens = 0;
	let cached = 0;
	let paid = 0;
	let covered = 0;
	let unpriced = 0;
	for (const answer of answers) {
		tokens += answer.tokens;
		cached += answer.cached;
		if (answer.covered) covered += answer.value;
		else paid += answer.value;
		if (answer.value === 0 && answer.tokens > 0) unpriced += 1;
	}
	return { ...sum, tokens, cached, paid, covered, unpriced };
}

function rowsBy(answers: readonly Answer[], keyOf: (answer: Answer) => string): StatRow[] {
	return [...Map.groupBy(answers, keyOf)].map(([key, group]) => ({ key, ...sumOf(group) }));
}

/** `answers` by `keyOf`, each group again by `partOf`, the most used first. */
function groupsBy(
	answers: readonly Answer[],
	keyOf: (answer: Answer) => string,
	partOf: (answer: Answer) => string,
): StatGroup[] {
	return [...Map.groupBy(answers, keyOf)]
		.map(([key, group]) => ({ key, ...sumOf(group), parts: rowsBy(group, partOf).sort(mostUsed) }))
		.sort(mostUsed);
}

const providerOf = ({ provider }: Answer) => provider;
const modelOf = ({ model }: Answer) => model;

const mostUsed = (a: StatRow, b: StatRow) => b.answers - a.answers || b.tokens - a.tokens;

/** "2026-12-29" in the server's time zone. */
export function dayKey(at: Date): string {
	const two = (value: number) => String(value).padStart(2, "0");
	return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

/** Midnight `days` days before `now`'s day, by the calendar (a day with a clock change is still one). */
function midnight(now: Date, days: number): number {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime();
}

/** The first moment the longest range covers. */
export function oldestShown(now: Date): number {
	return midnight(now, LONGEST - 1);
}

function rangeOf(answers: readonly Answer[], days: number, now: Date): StatRange {
	const from = midnight(now, days - 1);
	const within = answers.filter(({ at }) => at >= from);
	const partOf = ({ at }: Answer) => {
		const hour = new Date(at).getHours();
		return DAY_PARTS.findLast((part) => hour >= part.from)?.key ?? DAY_PARTS[0].key;
	};
	const parts = rowsBy(within, partOf);
	return {
		days,
		total: sumOf(within),
		providers: groupsBy(within, providerOf, modelOf),
		models: groupsBy(within, modelOf, providerOf),
		folders: rowsBy(within, ({ folder }) => folder).sort(mostUsed),
		weekdays: rowsBy(within, ({ at }) => String((new Date(at).getDay() + 6) % 7)).sort((a, b) =>
			a.key.localeCompare(b.key),
		),
		times: DAY_PARTS.flatMap(({ key }) => parts.filter((part) => part.key === key)),
	};
}

function daysOf(answers: readonly Answer[], now: Date): StatDay[] {
	const from = oldestShown(now);
	const days = Map.groupBy(
		answers.filter(({ at }) => at >= from),
		({ at }) => dayKey(new Date(at)),
	);
	return [...days]
		.map(([day, group]) => ({
			day,
			provider: rowsBy(group, providerOf).sort(mostUsed)[0]?.key ?? "",
			model: rowsBy(group, modelOf).sort(mostUsed)[0]?.key ?? "",
			...sumOf(group),
		}))
		.sort((a, b) => a.day.localeCompare(b.day));
}

/** The page's stats of `answers` at `now`. */
export function sessionStats(
	answers: readonly Answer[],
	problems: readonly StatProblem[],
	now: Date,
): Omit<SessionStats, "checkedAt"> {
	return {
		today: dayKey(now),
		ranges: RANGES.map((days) => rangeOf(answers, days, now)),
		days: daysOf(answers, now),
		problems: [...problems],
	};
}
