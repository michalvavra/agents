// The breakdown table's lines: the figures of a range by provider, model, folder, weekday or time of day, named and
// ordered as the page shows them. Pure, so the order and the names are tested without a page.

import type { StatRange, StatRow } from "./contract.ts";
import type { UsageTexts } from "./messages.ts";
import type { ProviderLooks } from "./provider-colors.ts";
import { DAY_PARTS } from "./session-stats.ts";

/** What the page counts by. */
export const USAGE_METRICS = ["sessions", "answers", "tokens"] as const;

/** One thing to count by. */
export type UsageMetric = (typeof USAGE_METRICS)[number];

/** What the page breaks a range down by. */
export const USAGE_BREAKDOWNS = ["provider", "model", "folder", "weekday", "time"] as const;

/** One way to break a range down. */
export type UsageBreakdown = (typeof USAGE_BREAKDOWNS)[number];

/** How many models or folders the table shows: the rest are hardly used. */
const ROWS_SHOWN = 10;

/** A line's figures and its name. */
export type BreakdownPart = { readonly row: StatRow; readonly name: string };

/** A table's line, and the lines it opens to (none: it doesn't open). */
export type BreakdownLine = BreakdownPart & {
	/** The colour of its provider, a CSS value. */
	readonly color?: string;
	/** What stands beside the name: a model's provider. */
	readonly aside?: string;
	readonly parts: readonly BreakdownPart[];
};

/** What the lines are named and ordered with. */
export type BreakdownOptions = {
	readonly metric: UsageMetric;
	readonly providers: ProviderLooks;
	readonly t: UsageTexts;
	readonly locale: string | undefined;
};

/** The lines of `range` by `by`: weekdays and times in their own order, everything else the most used first. */
export function breakdownLines(
	range: StatRange,
	by: UsageBreakdown,
	{ metric, providers: { nameOf, colorOf }, t, locale }: BreakdownOptions,
): readonly BreakdownLine[] {
	const ranked = <Row extends StatRow>(rows: readonly Row[]) => rows.toSorted((a, b) => b[metric] - a[metric]);
	const named = (rows: readonly StatRow[], name: (key: string) => string) =>
		rows.map((row) => ({ row, name: name(row.key) }));
	const plain = (rows: readonly StatRow[], name: (key: string) => string): readonly BreakdownLine[] =>
		named(rows, name).map((part) => ({ ...part, parts: [] }));
	switch (by) {
		case "provider":
			return ranked(range.providers).map((row) => ({
				row,
				name: nameOf(row.key),
				color: colorOf(row.key),
				parts: named(ranked(row.parts), (model) => model),
			}));
		case "model":
			return ranked(range.models)
				.slice(0, ROWS_SHOWN)
				.map((row) => {
					const [first, ...others] = row.parts;
					// One provider stands beside the model: opening to that one line would say nothing more.
					const isShared = first === undefined || others.length > 0;
					return {
						row,
						name: row.key,
						aside: isShared ? t("providers", row.parts.length) : nameOf(first.key),
						parts: isShared ? named(ranked(row.parts), nameOf) : [],
					};
				});
		case "folder":
			return plain(ranked(range.folders).slice(0, ROWS_SHOWN), (key) => (key === "" ? t("noFolder") : key));
		case "weekday":
			// 2026-01-05 is a Monday, weekday 0.
			return plain(range.weekdays, (key) =>
				new Date(2026, 0, 5 + Number(key)).toLocaleDateString(locale, { weekday: "long" }),
			);
		case "time":
			return DAY_PARTS.flatMap(({ key }) =>
				plain(
					range.times.filter((row) => row.key === key),
					() => t(key),
				),
			);
	}
}
