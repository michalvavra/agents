// What a provider's server facet needs to show its subscription here: the registry it contributes a source to, the
// source's shape, and a maker for its limits. Server code only.

import type { Context, EpochMs, KindName, Registry } from "@earendil-works/pi-roam/v1";
import type { BillingKind, LimitGroup, SubscriptionReading, UsageWindow } from "./contract.ts";
import { usagePlugin } from "./plugin.ts";

export {
	DEFAULT_LIMIT_GROUP,
	type LimitGroup,
	type LimitResets,
	type SubscriptionReading,
	type UsageWindow,
} from "./contract.ts";

/** One subscription: everything the page needs to show it and its models' use (README, "Add a subscription"). */
export type SubscriptionSource = {
	/** The provider id its models answer under in sessions: it joins the limits to the sessions' figures. */
	readonly id: string;
	readonly title: string;
	/** An `https:` page where a person manages it. */
	readonly manageUrl?: string;
	/** `"subscription"`: a flat plan, its answers cost nothing more; `"usage"`: each answer is paid for. */
	readonly billing: BillingKind;
	/** The kind of its model provider, whose models it is about; left out: Pi Roam's own provider of this `id`. */
	readonly providerKind?: KindName;
	/** `false`: it has no chat models (classifiers alone, say), so it has no place in the model preferences. */
	readonly hasChatModels?: false;
	/** Its models by the limits they share; left out: all of them share every limit without `modelPrefixes`. */
	readonly limitGroups?: readonly LimitGroup[];
	/** Reads it now, or throws an error in words a person can act on. */
	readonly read: (ctx: Context) => Promise<SubscriptionReading>;
};

/** The subscription sources: each provider's facet contributes its own, the overview reads them all. */
export const SubscriptionSources: Registry<readonly SubscriptionSource[], readonly SubscriptionSource[]> =
	usagePlugin.registry<readonly SubscriptionSource[], readonly SubscriptionSource[]>("sources", { version: 1 });

const HOUR_MS = 60 * 60 * 1000;

/**
 * A limit from what a provider reports: whose it is ("Gemini"), its length in hours (5, 168 for a week), how much of it
 * is used and when it resets. Out of range figures are brought back in; an unknown reset is left out.
 */
export function usageLimit(name: string, hours: number, usedPercent: number, resetsAt?: Date): UsageWindow {
	const period = hours % 24 === 0 ? `${hours / 24}d` : `${hours}h`;
	const resets = resetsAt?.getTime() ?? Number.NaN;
	return {
		id: `${name}:${period}`,
		name,
		period,
		usedPercent: Math.min(100, Math.max(0, usedPercent)),
		windowMs: hours * HOUR_MS,
		// The brand only marks milliseconds since the epoch, which a valid `Date`'s time is.
		...(Number.isFinite(resets) ? { resetsAt: resets as EpochMs } : {}),
	};
}
