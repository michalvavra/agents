// Resets of a used up limit that a provider has given a person to use when they like. Nobody but the person can: Usage
// only says that they are there. Pure.

import type { LimitResets, UsageWindow } from "./contract.ts";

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
