// Numbers, times and order of what the page shows. Pure functions, shared with the tests.

import type { UsageCredit, UsageReport, UsageWindow } from "./contract.ts";

/** A window against an even pace through it. */
export type Pace = {
	/** How much of the window has passed, in percent. */
	readonly elapsed: number;
	/** How long until it resets, in milliseconds (0: due). */
	readonly left: number;
	/** Whether more is used than time has passed. */
	readonly fast: boolean;
};

export function clamp(value: number): number {
	return Math.min(100, Math.max(0, value));
}

/** "5d 16h", "4h 32m", "12m". */
export function duration(ms: number): string {
	const minutes = Math.max(1, Math.round(ms / 60_000));
	const days = Math.floor(minutes / 1440);
	const hours = Math.floor((minutes % 1440) / 60);
	const rest = minutes % 60;
	if (days > 0) return `${days}d ${hours}h`;
	if (hours > 0) return `${hours}h ${rest}m`;
	return `${rest}m`;
}

/** "$28.45" from an amount in its currency's major unit. */
export function money({ remaining, currency }: UsageCredit, locale?: string): string {
	try {
		return new Intl.NumberFormat(locale, { style: "currency", currency }).format(remaining);
	} catch {
		return `${remaining.toFixed(2)} ${currency}`;
	}
}

/** "$1,104", "$3.27", "$0": dollars, with cents below ten. */
export function dollars(value: number, locale?: string): string {
	const digits = value > 0 && value < 10 ? 2 : 0;
	return new Intl.NumberFormat(locale, {
		style: "currency",
		currency: "USD",
		minimumFractionDigits: digits,
		maximumFractionDigits: digits,
	}).format(value);
}

/** "2,786", "13.4K", "738.8M": whole up to ten thousand, then short. */
export function count(value: number, locale?: string): string {
	return new Intl.NumberFormat(
		locale,
		value < 10_000 ? { maximumFractionDigits: 0 } : { notation: "compact", maximumFractionDigits: 1 },
	).format(value);
}

/** `part` of `whole` as "18%", "<1%"; "0%" of nothing. */
export function share(part: number, whole: number): string {
	const percent = whole > 0 ? (part / whole) * 100 : 0;
	return percent > 0 && percent < 1 ? "<1%" : `${Math.round(percent)}%`;
}

/** A window's standing at `now`; `undefined` when its length or reset is unknown. */
export function paceOf(
	{ usedPercent, resetsAt, windowMs }: Pick<UsageWindow, "usedPercent" | "resetsAt" | "windowMs">,
	now: number,
): Pace | undefined {
	if (resetsAt === undefined || windowMs === undefined || windowMs <= 0) return undefined;
	const left = Math.max(0, resetsAt - now);
	const elapsed = clamp((1 - left / windowMs) * 100);
	return { elapsed, left, fast: usedPercent > elapsed };
}

/** A limit's colour: nearly used up, or on the way there (over half used, faster than an even pace). */
export function alarmOf(usedPercent: number, pace: Pace | undefined): "neutral" | "warning" | "negative" {
	if (usedPercent >= 95) return "negative";
	return usedPercent >= 80 || (usedPercent >= 50 && pace?.fast === true) ? "warning" : "neutral";
}

/** Windows by model as the source orders them, each model's shortest window first. */
export function orderWindows(windows: readonly UsageWindow[]): readonly UsageWindow[] {
	const names = [...new Set(windows.map(({ name }) => name))];
	const length = ({ windowMs }: UsageWindow) => windowMs ?? Number.POSITIVE_INFINITY;
	return names.flatMap((name) =>
		windows.filter((window) => window.name === name).sort((a, b) => (length(a) < length(b) ? -1 : 1)),
	);
}

/** The most used limit of all reports, in percent; `undefined` when none reports one. */
export function highestUse(reports: readonly UsageReport[]): number | undefined {
	const used = reports.flatMap(({ windows }) => windows.map(({ usedPercent }) => usedPercent));
	return used.length === 0 ? undefined : Math.max(...used);
}
