// The Usage thing as the page holds it: found at Global and held in one step, so the page and the sidebar's link share
// one answer to "is it there, may I see it, what does it say".

import { idOf, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { type Hold, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { UsageOverviewKind } from "./contract.ts";

/** What is read of the thing from the start; the sessions' stats only while they show, as the server then holds them. */
const USAGE_READ = ["snapshot"] as const;
const USAGE_THINGS = { kind: UsageOverviewKind } as const;

/** The hold's states: loading, unavailable, failed with its words, or ready with the thing. */
export type UsageHold = Hold<(typeof UsageOverviewKind)["contract"], typeof USAGE_READ>;
/** The thing once it is ready: its snapshot, and what the reader may do. */
export type UsageHeld = Extract<UsageHold, { readonly kind: "ready" }>["held"];

/** Holds the Usage thing while the caller shows. */
export function useUsageThing(): UsageHold {
	const things = useThings(PI_WORKSPACE, USAGE_THINGS);
	const row = things.kind === "ready" ? things.rows.find(({ hidden }) => !hidden) : undefined;
	const overview = row && idOf(UsageOverviewKind, row);
	const hold = useThing(UsageOverviewKind, PI_WORKSPACE, overview, USAGE_READ);
	if (things.kind !== "ready") return things;
	// Listed whole and not in it: hidden, or the reader has no role. Without an id the hold would stay loading.
	return overview === undefined ? { kind: "unavailable", why: undefined } : hold;
}
