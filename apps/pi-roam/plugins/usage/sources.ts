// The registry subscription sources contribute to (`michalvavra-provider-stats/sources`): providers add their own, and
// the overview serves every source it finds. Server code only.

import type { EpochMs, Registry } from "@earendil-works/pi-roam/v1";
import type { SubscriptionSource, UsageWindow } from "./contract.ts";
import { providerStatsPlugin } from "./plugin.ts";

/** The usage sources, one entry per provider; each facet contributes its sources, the overview reads them all. */
export const SubscriptionSources: Registry<readonly SubscriptionSource[], readonly SubscriptionSource[]> =
	providerStatsPlugin.registry<readonly SubscriptionSource[], readonly SubscriptionSource[]>("sources", {
		version: 1,
	});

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
		...(Number.isFinite(resets) ? { resetsAt: resets as EpochMs } : {}),
	};
}
