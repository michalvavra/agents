// The time, a minute at a time: what is left of a limit counts down while the page stays open.

import { useSyncExternalStore } from "react";

const MINUTE_MS = 60_000;

/** The current minute's start in epoch milliseconds; the caller renders again as it changes. */
export function useCurrentMinute(): number {
	return useSyncExternalStore(followMinute, currentMinute);
}

function currentMinute(): number {
	return Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
}

/** Looks four times a minute, so the change shows soon after it, whenever the page opened. */
function followMinute(changed: () => void): () => void {
	const timer = setInterval(changed, MINUTE_MS / 4);
	return () => clearInterval(timer);
}
