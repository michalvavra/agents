// The Usage thing as a component gets it, with the figures a case needs: no server reports a provider's limits or a
// failure at will.

import { DEFAULT_LIMIT_GROUP, type UsageReport } from "../contract.ts";
import type { UsageHeld } from "../usage-hold.ts";

/** What a source of one limit group declares, for a report. */
export const PLAN = {
	billing: "subscription",
	limitGroups: [{ key: DEFAULT_LIMIT_GROUP }],
	covered: true,
} satisfies Partial<UsageReport>;
export const PAID = { ...PLAN, billing: "usage" } satisfies Partial<UsageReport>;

/** A held thing with `reports`, its refreshes noted in `asked`; without `asked` the reader may not refresh. */
export function heldUsage(reports: readonly UsageReport[], asked?: unknown[]): UsageHeld {
	const manage = { refresh: async (args: unknown) => void asked?.push(args) };
	// The components read these members alone; a real one is made only by a hold.
	return {
		data: { snapshot: { reports, checkedAt: reports[0]?.checkedAt ?? 0 } },
		can: asked === undefined ? {} : { manage },
	} as unknown as UsageHeld;
}
