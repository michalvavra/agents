// What the page counts of the sessions' answers: totals and breakdowns over the last 7, 30 and 90 days, and each day's
// use. Pure functions; days, weekdays and hours are the server's own.

import type { SessionStats, StatDay, StatGroup, StatProblem, StatRange, StatRow, UsedAmounts } from "./contract.ts";

/** One answer of a model, as a session's store has it. */
export type SessionAnswer = {
	readonly session: string;
	/** Where the session works, `~` for the home folder; `""`: a folder of its own. */
	readonly folder: string;
	/** Pi Roam's id of the provider: "claude-code", "radius". */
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

/** The ranges the page offers, in days; the calendar shows the last, the longest. */
export const STAT_RANGE_DAYS = [7, 30, 90] as const;
const LONGEST_DAYS = 90;

/** The parts of a day by their first hour, in the day's order. */
export const DAY_PARTS = [
	{ key: "night", from: 0 },
	{ key: "morning", from: 6 },
	{ key: "afternoon", from: 12 },
	{ key: "evening", from: 17 },
	{ key: "late", from: 22 },
] as const;

function amountsOf(answers: readonly SessionAnswer[]): UsedAmounts {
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
	const sessions = new Set(answers.map(({ session }) => session)).size;
	return { sessions, answers: answers.length, tokens, cached, paid, covered, unpriced };
}

type KeyOf = (answer: SessionAnswer) => string;
const providerOf: KeyOf = ({ provider }) => provider;
const modelOf: KeyOf = ({ model }) => model;

const byMostUsed = (a: StatRow, b: StatRow) => b.answers - a.answers || b.tokens - a.tokens;

function rowsBy(answers: readonly SessionAnswer[], keyOf: KeyOf): StatRow[] {
	return [...Map.groupBy(answers, keyOf)].map(([key, group]) => ({ key, ...amountsOf(group) }));
}

/** `answers` by `keyOf`, each group again by `partOf`, the most used first. */
function groupsBy(answers: readonly SessionAnswer[], keyOf: KeyOf, partOf: KeyOf): StatGroup[] {
	return [...Map.groupBy(answers, keyOf)]
		.map(([key, group]) => ({ key, ...amountsOf(group), parts: rowsBy(group, partOf).sort(byMostUsed) }))
		.sort(byMostUsed);
}

/** "2026-12-29" in the server's time zone. */
function dayKey(at: Date): string {
	const two = (value: number) => String(value).padStart(2, "0");
	return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

/** Midnight `days` days before `now`'s day, by the calendar (a day with a clock change is still one). */
function midnightBefore(now: Date, days: number): number {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime();
}

function rangeOf(answers: readonly SessionAnswer[], days: number, now: Date): StatRange {
	const from = midnightBefore(now, days - 1);
	const within = answers.filter(({ at }) => at >= from);
	const times = rowsBy(within, ({ at }) => {
		const hour = new Date(at).getHours();
		return DAY_PARTS.findLast((part) => hour >= part.from)?.key ?? DAY_PARTS[0].key;
	});
	// Monday is 0.
	const weekdays = rowsBy(within, ({ at }) => String((new Date(at).getDay() + 6) % 7));
	return {
		days,
		total: amountsOf(within),
		providers: groupsBy(within, providerOf, modelOf),
		models: groupsBy(within, modelOf, providerOf),
		folders: rowsBy(within, ({ folder }) => folder).sort(byMostUsed),
		weekdays: weekdays.sort((a, b) => a.key.localeCompare(b.key)),
		times: DAY_PARTS.flatMap(({ key }) => times.filter((time) => time.key === key)),
	};
}

function daysOf(answers: readonly SessionAnswer[], now: Date): StatDay[] {
	const from = midnightBefore(now, LONGEST_DAYS - 1);
	const days = Map.groupBy(
		answers.filter(({ at }) => at >= from),
		({ at }) => dayKey(new Date(at)),
	);
	return [...days]
		.map(([day, group]) => ({
			day,
			provider: rowsBy(group, providerOf).sort(byMostUsed)[0]?.key ?? "",
			model: rowsBy(group, modelOf).sort(byMostUsed)[0]?.key ?? "",
			...amountsOf(group),
		}))
		.sort((a, b) => a.day.localeCompare(b.day));
}

/** The page's stats of `answers` at `now`. */
export function sessionStats(
	answers: readonly SessionAnswer[],
	problems: readonly StatProblem[],
	now: Date,
): Omit<SessionStats, "checkedAt"> {
	return {
		today: dayKey(now),
		ranges: STAT_RANGE_DAYS.map((days) => rangeOf(answers, days, now)),
		days: daysOf(answers, now),
		problems: [...problems],
	};
}
