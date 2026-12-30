// Figures kept fresh while someone looks: a refresh is asked for when they are older than 5 minutes, as they come into
// view, when the page comes back to the front (a phone unlocked) and while it stays there. A page behind asks nothing.

import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef } from "react";
import { NO_TIME } from "@earendil-works/pi-roam/v1";
import { FRESH_FIGURES_MS, type UsageSnapshot } from "./contract.ts";
import type { UsageHeld } from "./usage-hold.ts";

const LOOK_EVERY_MS = 30 * 1000;

/** Keeps figures read `at` fresh (0: never read, `Infinity`: not known yet); no `refresh`: the reader may not. */
export function useFreshFigures(at: number, refresh: (() => Promise<unknown>) | undefined): void {
	// One at a time: the figures may change while a refresh is still out.
	const running = useRef(false);
	const look = useEffectEvent(() => {
		if (refresh === undefined || running.current) return;
		if (document.visibilityState !== "visible" || Date.now() - at < FRESH_FIGURES_MS) return;
		running.current = true;
		void refresh().finally(() => {
			running.current = false;
		});
	});
	const mayRefresh = refresh !== undefined;
	// Looks anew at each new `at`: a provider that comes late is read at once.
	useEffect(() => {
		if (!mayRefresh) return;
		// Its own function each time: an effect event is only called, never handed on.
		const lookNow = () => look();
		lookNow();
		const timer = setInterval(lookNow, LOOK_EVERY_MS);
		document.addEventListener("visibilitychange", lookNow);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", lookNow);
		};
	}, [mayRefresh, at]);
}

/** Keeps the subscriptions fresh while the caller shows, for a reader who may refresh them (`manage`). */
export function useFreshSubscriptions({ reports }: UsageSnapshot, manage: UsageHeld["can"]["manage"]): void {
	const action = useAction(manage);
	// Of no reports this is `Infinity`: nothing to refresh yet.
	// Figures an earlier version kept count as never read: they don't say which models they are about.
	const oldest = Math.min(...reports.map(({ covered, checkedAt }) => (covered === true ? checkedAt : NO_TIME)));
	useFreshFigures(oldest, manage && (() => action.run((ctx) => manage.refresh({ maxAge: FRESH_FIGURES_MS }, ctx))));
}
