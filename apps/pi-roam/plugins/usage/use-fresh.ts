// Figures kept fresh while someone looks: `refresh` is asked for when they are older than 5 minutes, as they come into
// view, when the page comes back to the front (a phone unlocked) and while it stays there. A page behind asks nothing.

import { useEffect, useRef } from "react";

/** How old figures may be before new ones are read. */
export const FRESH_MS = 5 * 60 * 1000;
const LOOK_MS = 30 * 1000;

/** Keeps figures read `at` fresh (0: never read, `Infinity`: not known yet); no `refresh`: the reader may not. */
export function useFresh(at: number, refresh: (() => Promise<unknown>) | undefined): void {
	const latest = useRef(refresh);
	latest.current = refresh;
	// One at a time: the figures may change while a refresh is still out.
	const running = useRef(false);
	const may = refresh !== undefined;
	// Looks anew at each new `at`: a provider that comes late is read at once.
	useEffect(() => {
		if (!may) return;
		const look = () => {
			if (running.current || document.visibilityState !== "visible" || Date.now() - at < FRESH_MS) return;
			running.current = true;
			latest.current?.().finally(() => {
				running.current = false;
			});
		};
		look();
		const timer = setInterval(look, LOOK_MS);
		document.addEventListener("visibilitychange", look);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", look);
		};
	}, [may, at]);
}
