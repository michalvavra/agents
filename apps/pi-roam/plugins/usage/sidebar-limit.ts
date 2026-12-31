// Which limit the sidebar's ring shows: the choices there are, the limit a choice stands for now, and what the ring says
// of it. Pure, so that it never names one limit and shows another is tested without a page.

import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { LimitChoice, SidebarLimit, UsageReport, UsageWindow } from "./contract.ts";
import { clampPercent, limitFullName, orderLimits } from "./usage-format.ts";
import type { UsageTexts } from "./messages.ts";

/** A limit a subscription reports now. */
type ReportedLimit = {
	readonly choice: LimitChoice;
	/** Its name, with the subscription's where another one has a limit of the same name. */
	readonly label: string;
	readonly window: UsageWindow;
	/** When it was last read, if the newest read failed. */
	readonly staleSince: EpochMs | undefined;
};

/** The limit the ring shows, and what it says: the ring's name and its tooltip. */
export type ShownLimit = { readonly window: UsageWindow; readonly text: string };

/** One option of the setting. */
export type SidebarLimitOption = { readonly value: string; readonly label: string; readonly limit: SidebarLimit };

/** What the texts are written with, and the time in epoch milliseconds. */
export type SidebarLimitOptions = {
	readonly t: UsageTexts;
	readonly locale: string | undefined;
	readonly now: number;
};

/**
 * The limit `chosen` stands for now. Where it isn't reported it is the most used one, and the text says so; nothing
 * while no limit is reported, or while the chosen one's subscription hasn't been read yet.
 */
export function shownLimit(
	reports: readonly UsageReport[],
	chosen: SidebarLimit,
	options: SidebarLimitOptions,
): ShownLimit | undefined {
	const { t, locale } = options;
	const limits = reportedLimits(reports, options);
	const mostUsed = limits.reduce<ReportedLimit | undefined>(
		(most, limit) => (most === undefined || limit.window.usedPercent > most.window.usedPercent ? limit : most),
		undefined,
	);
	const show = ({ window, label, staleSince }: ReportedLimit, sentence: (said: string) => string): ShownLimit => {
		const said = sentence(t("limitUsed", label, Math.round(clampPercent(window.usedPercent))));
		if (staleSince === undefined) return { window, text: said };
		const when = new Date(staleSince).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
		return { window, text: `${said}. ${t("stale", when)}` };
	};
	if (chosen.kind === "mostUsed") return mostUsed && show(mostUsed, (said) => t("mostUsedIs", said));
	const own = limits.find(({ choice }) => isSameLimit(choice, chosen));
	if (own !== undefined) return show(own, (said) => said);
	const report = reports.find(({ id }) => id === chosen.source);
	// Never read, and no failure either: it may still report the chosen limit in a moment.
	if (report?.checkedAt === 0 && report.error === undefined) return undefined;
	return mostUsed && show(mostUsed, (said) => t("mostUsedInstead", limitFullName(chosen, t), said));
}

/**
 * The setting's options: the most used limit, then every limit reported now. `chosen` is always among them, also while
 * it isn't reported: opening the setting must not look like another choice.
 */
export function sidebarLimitOptions(
	reports: readonly UsageReport[],
	chosen: SidebarLimit,
	options: SidebarLimitOptions,
): readonly SidebarLimitOption[] {
	const { t } = options;
	const option = (limit: SidebarLimit, label: string) => ({ value: sidebarLimitKey(limit), label, limit });
	const offered = [
		option({ kind: "mostUsed" }, t("mostUsed")),
		...reportedLimits(reports, options).map(({ choice, label }) => option(choice, label)),
	];
	if (chosen.kind === "mostUsed" || offered.some(({ limit }) => isSameLimit(limit, chosen))) return offered;
	return [...offered, option(chosen, t("notReported", limitFullName(chosen, t)))];
}

/** A choice as one string, for a control's value: the same for the same choice. */
export function sidebarLimitKey(limit: SidebarLimit): string {
	return limit.kind === "mostUsed" ? limit.kind : JSON.stringify([limit.source, limit.name, limit.period]);
}

/** Every limit the subscriptions report now, as the page orders them, each once. */
function reportedLimits(reports: readonly UsageReport[], { t, now }: SidebarLimitOptions): readonly ReportedLimit[] {
	const limits = reports.flatMap(({ id, title, windows, error, checkedAt }) =>
		orderLimits(windows)
			// Its last good figure, from before it reset: it says nothing about now, and nothing newer could be read.
			.filter(({ resetsAt }) => error === undefined || resetsAt === undefined || resetsAt > now)
			.map((window) => ({
				choice: { kind: "limit", source: id, name: window.name, period: window.period } as const,
				title,
				name: limitFullName(window, t),
				window,
				staleSince: error === undefined ? undefined : checkedAt,
			})),
	);
	const byKey = Map.groupBy(limits, ({ choice }) => sidebarLimitKey(choice));
	const unique = [...byKey.values()].flatMap(([first]) => (first === undefined ? [] : [first]));
	return unique.map(({ title, name, ...limit }) => ({
		...limit,
		label: unique.some((other) => other.name === name && other.choice.source !== limit.choice.source)
			? `${name} (${title})`
			: name,
	}));
}

/** Whether `limit` is the limit `choice`. */
function isSameLimit(limit: SidebarLimit, choice: LimitChoice): boolean {
	return (
		limit.kind === "limit" &&
		limit.source === choice.source &&
		limit.name === choice.name &&
		limit.period === choice.period
	);
}
