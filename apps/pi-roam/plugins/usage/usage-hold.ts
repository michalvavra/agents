// The Usage thing as the page holds it: found at Global and held in one step, so the page and the sidebar's link share
// one answer to "is it there, may I see it, what does it say".

import { idOf, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { type Held, type Hold, type Read, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { UsageOverviewKind } from "./contract.ts";

const USAGE_THINGS = { kind: UsageOverviewKind } as const;

type UsageContract = (typeof UsageOverviewKind)["contract"];
/** The thing once it is ready: its snapshot, and what the reader may do. */
export type UsageHeld = Held<UsageContract, readonly ["snapshot"]>;

/** Holds the Usage thing while the caller shows, following the members `read` names. */
export function useUsageThing<const R extends Read<UsageContract>>(read: R): Hold<UsageContract, R> {
	const things = useThings(PI_WORKSPACE, USAGE_THINGS);
	const row = things.kind === "ready" ? things.rows.find(({ hidden }) => !hidden) : undefined;
	const overview = row && idOf(UsageOverviewKind, row);
	const hold = useThing(UsageOverviewKind, PI_WORKSPACE, overview, read);
	if (things.kind !== "ready") return things;
	// Listed whole and not in it: hidden, or the reader has no role. Without an id the hold would stay loading.
	return overview === undefined ? { kind: "unavailable", why: undefined } : hold;
}
