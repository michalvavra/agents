// Which models a limit counts, and what is left of them: the one place that joins a source's groups and windows to
// models, for the settings and for what agents are told. Also the resets of a used up limit that a provider has given a
// person to use when they like: nobody but the person can, so Usage only says that they are there. Pure.

import type { EpochMs, KindName } from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_LIMIT_GROUP,
	type LimitGroup,
	type LimitResets,
	type UsageCredit,
	type UsageReport,
	type UsageWindow,
} from "./contract.ts";

/** Under how much left, in percent, a limit is low. */
export const LOW_PERCENT = 15;

/** How a limit stands: `unknown` where no figure says, never "unlimited". */
export type LimitState = "ok" | "low" | "exhausted" | "unknown";

/** What is left of some models' limits: of the tightest one, or of the credit that pays for them. */
export type LimitStanding = {
	readonly state: LimitState;
	/** What is left of `window`, in percent. */
	readonly percentLeft?: number;
	/** The tightest limit. */
	readonly window?: UsageWindow;
	readonly credit?: UsageCredit;
	/** The limits that count too and have no figure for now: reset since they were read, or not reported. */
	readonly missing: readonly Pick<UsageWindow, "name" | "period">[];
};

/** A limit group's name: "Claude Code", "Antigravity Gemini". */
export function limitGroupName({ title }: Pick<UsageReport, "title">, { label }: LimitGroup): string {
	return label === undefined ? title : `${title} ${label}`;
}

/** Whether a model provider of kind `kind` offers the models `report` is about. */
export function isReportProvider({ id, providerKind }: UsageReport, kind: KindName): boolean {
	return kind === (providerKind ?? `pi.providers.${id}`);
}

/** Whether `prefixes` take in the model `id`: one is its beginning, up to the end of a part. None given: they do. */
function hasModelPrefix(prefixes: readonly string[] | undefined, id: string): boolean {
	const model = id.toLowerCase();
	return prefixes === undefined || prefixes.some((prefix) => model === prefix || model.startsWith(`${prefix}-`));
}

/** Whether the model `id` is one of `group`'s. */
export function isGroupModel({ modelPrefixes }: LimitGroup, id: string): boolean {
	return hasModelPrefix(modelPrefixes, id);
}

/** What is left at `now` for the model `id` of `group`; without an id, for the group's tightest limit whatever it counts. */
export function limitStanding(report: UsageReport, group: LimitGroup, now: number, id?: string): LimitStanding {
	const isUncovered = hasUncoveredWindows(report);
	const counting = (isUncovered ? [] : report.windows).filter(
		(window) =>
			(window.group ?? DEFAULT_LIMIT_GROUP) === group.key &&
			(id === undefined || hasModelPrefix(window.modelPrefixes, id)),
	);
	// Past its reset a figure is of the window before, which says nothing about now.
	const [past, current] = [
		counting.filter((window) => hasReset(window, now)),
		counting.filter((window) => !hasReset(window, now)),
	];
	const unreported = (group.periods ?? [])
		.filter((period) => !counting.some((window) => window.period === period))
		.map((period) => ({ name: limitGroupName(report, group), period }));
	const missing = [...past.map(({ name, period }) => ({ name, period })), ...unreported];
	const [tightest] = current.toSorted(
		// Of two used up alike, the one that resets last is what one waits for.
		(a, b) => b.usedPercent - a.usedPercent || (b.resetsAt ?? Infinity) - (a.resetsAt ?? Infinity),
	);
	if (tightest !== undefined) {
		const percentLeft = Math.round((100 - tightest.usedPercent) * 10) / 10;
		const state = tightest.usedPercent >= 100 ? "exhausted" : percentLeft < LOW_PERCENT ? "low" : "ok";
		return { state, percentLeft, window: tightest, missing };
	}
	const { credit } = report;
	if (isUncovered || counting.length > 0 || credit === undefined) return { state: "unknown", missing };
	// How much credit is little depends on the person: there is no "low" to tell.
	return { state: credit.remaining > 0 ? "ok" : "exhausted", credit, missing };
}

/** Whether `window` has reset since it was read. */
function hasReset({ resetsAt }: { readonly resetsAt?: EpochMs | undefined }, now: number): boolean {
	return resetsAt !== undefined && resetsAt <= now;
}

/** Whether `report`'s windows may count for models it doesn't say: an earlier version of the plugin kept them. */
export function hasUncoveredWindows({ covered, windows }: UsageReport): boolean {
	return covered !== true && windows.length > 0;
}

/** What a reading says of its resets. */
type ResetReading = { readonly limitResets?: LimitResets | undefined };

/**
 * The resets a person has at `now`; `undefined`: none, or none reported. Once the soonest has expired nobody knows how
 * many are left, until the next reading.
 */
export function usableLimitResets({ limitResets }: ResetReading, now: number): LimitResets | undefined {
	if (limitResets === undefined || limitResets.available === 0) return undefined;
	const { expiresAt } = limitResets;
	return expiresAt !== undefined && expiresAt <= now ? undefined : limitResets;
}

/** Whether `resets` may bring back what is used of `window`: they do where they don't say what they are for. */
export function canResetLimit({ periods }: LimitResets, { period }: Pick<UsageWindow, "period">): boolean {
	return periods === undefined || periods.includes(period);
}
