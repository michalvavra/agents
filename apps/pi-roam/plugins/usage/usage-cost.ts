// What some use cost, in words: what was paid apart from what a subscription covers, which is marked `*` as it is no
// real cost. Pure, so the table, the totals and the calendar say it the same way.

import type { UsedAmounts } from "./contract.ts";
import type { UsageTexts } from "./messages.ts";
import { formatCount, formatDollars } from "./usage-format.ts";

/** A name and its value, as a tooltip lists them. */
export type FigureLine = readonly [name: string, value: string];

/** A cost as a cell's text, a tooltip's lines, and what to add where answers had no price. */
export type UsageCost = {
	readonly text: string;
	readonly lines: readonly FigureLine[];
	readonly note?: string;
};

/** The cost of `used`, in the texts `t` and the numbers of `locale`. */
export function usageCost(used: UsedAmounts, t: UsageTexts, locale: string | undefined): UsageCost {
	const { paid, covered, unpriced, answers } = used;
	const lines: FigureLine[] = [];
	if (paid > 0) lines.push([t("paid"), formatDollars(paid, locale)]);
	if (covered > 0) lines.push([t("covered"), `${formatDollars(covered, locale)}*`]);
	const text = lines.length === 0 ? "—" : `${formatDollars(paid + covered, locale)}${covered > 0 ? "*" : ""}`;
	if (unpriced === 0) return { text, lines };
	return { text, lines, note: unpriced === answers ? t("noPrice") : t("partlyPriced", formatCount(unpriced, locale)) };
}
