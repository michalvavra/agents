// How the page writes numbers, times and shares, and how it orders and colours limits. Pure functions.

import type { UsageCredit, UsageReport, UsageWindow } from "./contract.ts";

/** A limit against an even pace through its window. */
export type LimitPace = {
	/** How much of the window has passed, in percent. */
	readonly elapsed: number;
	/** How long until it resets, in milliseconds (0: due). */
	readonly left: number;
	/** Whether more is used than time has passed. */
	readonly fast: boolean;
};

/** How alarming a limit is: `negative` is nearly used up, `warning` on the way there. */
export type LimitAlarm = "neutral" | "warning" | "negative";

/** `value` brought into 0 to 100. */
export function clampPercent(value: number): number {
	return Math.min(100, Math.max(0, value));
}

/** "5d 16h", "4h 32m", "12m". */
export function formatDuration(ms: number): string {
	const minutes = Math.max(1, Math.round(ms / 60_000));
	const days = Math.floor(minutes / 1440);
	const hours = Math.floor((minutes % 1440) / 60);
	const rest = minutes % 60;
	if (days > 0) return `${days}d ${hours}h`;
	if (hours > 0) return `${hours}h ${rest}m`;
	return `${rest}m`;
}

/** "$28.45" from a balance. */
export function formatCredit({ remaining, currency }: UsageCredit, locale?: string): string {
	try {
		return new Intl.NumberFormat(locale, { style: "currency", currency }).format(remaining);
	} catch {
		// `Intl` throws for a currency code it can't parse; a source may report its own ("credits").
		return `${remaining.toFixed(2)} ${currency}`;
	}
}

/** "$1,104", "$3.27", "$0": dollars, with cents below ten. */
export function formatDollars(value: number, locale?: string): string {
	const digits = value > 0 && value < 10 ? 2 : 0;
	return new Intl.NumberFormat(locale, {
		style: "currency",
		currency: "USD",
		minimumFractionDigits: digits,
		maximumFractionDigits: digits,
	}).format(value);
}

/** "2,786", "13.4K", "738.8M": whole up to ten thousand, then short. */
export function formatCount(value: number, locale?: string): string {
	return new Intl.NumberFormat(
		locale,
		value < 10_000 ? { maximumFractionDigits: 0 } : { notation: "compact", maximumFractionDigits: 1 },
	).format(value);
}

/** `part` of `whole` as "18%", "<1%"; "0%" of nothing. */
export function formatShare(part: number, whole: number): string {
	const percent = whole > 0 ? (part / whole) * 100 : 0;
	return percent > 0 && percent < 1 ? "<1%" : `${Math.round(percent)}%`;
}

/** A limit's pace at `now`; `undefined` when its length or reset is unknown. */
export function limitPace(
	{ usedPercent, resetsAt, windowMs }: Pick<UsageWindow, "usedPercent" | "resetsAt" | "windowMs">,
	now: number,
): LimitPace | undefined {
	if (resetsAt === undefined || windowMs === undefined || windowMs <= 0) return undefined;
	const left = Math.max(0, resetsAt - now);
	const elapsed = clampPercent((1 - left / windowMs) * 100);
	return { elapsed, left, fast: usedPercent > elapsed };
}

/** A limit's alarm: nearly used up, or on the way there (over half used, faster than an even pace). */
export function limitAlarm(usedPercent: number, pace?: LimitPace): LimitAlarm {
	if (usedPercent >= 95) return "negative";
	return usedPercent >= 80 || (usedPercent >= 50 && pace?.fast === true) ? "warning" : "neutral";
}

/** Limits by model as the source orders them, each model's shortest window first. */
export function orderLimits(windows: readonly UsageWindow[]): readonly UsageWindow[] {
	const names = [...new Set(windows.map(({ name }) => name))];
	const length = ({ windowMs }: UsageWindow) => windowMs ?? Number.MAX_VALUE;
	return names.flatMap((name) =>
		windows.filter((window) => window.name === name).sort((a, b) => length(a) - length(b)),
	);
}

/** The most used limit of all reports, in percent; `undefined` when none reports one. */
export function highestLimit(reports: readonly UsageReport[]): number | undefined {
	const used = reports.flatMap(({ windows }) => windows.map(({ usedPercent }) => usedPercent));
	return used.length === 0 ? undefined : Math.max(...used);
}
