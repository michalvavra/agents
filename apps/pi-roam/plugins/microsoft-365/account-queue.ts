// Microsoft takes four calls at a time on a mailbox and refuses the rest with a 429. Calls wait their turn here, and one
// refused so is made again: Microsoft did nothing with it, so nothing is sent or changed twice.

import { setTimeout as sleep } from "node:timers/promises";

const CALLS_AT_ONCE = 3;
const TRIES_MAX = 4;
const PAUSE_MS_MAX = 30_000;

/** Runs work for an account once it has a place, in the order asked. */
export type AccountQueue = <T>(account: string, work: () => Promise<T>) => Promise<T>;

/** A queue of its own, with at most `CALLS_AT_ONCE` side by side for each account. */
export function createAccountQueue(): AccountQueue {
	const running = new Map<string, number>();
	const waiting = new Map<string, (() => void)[]>();
	return async (account, work) => {
		const now = running.get(account) ?? 0;
		if (now < CALLS_AT_ONCE) running.set(account, now + 1);
		// The one that ends hands its place over.
		else await new Promise<void>((go) => waiting.set(account, [...(waiting.get(account) ?? []), go]));
		try {
			return await work();
		} finally {
			const [next, ...rest] = waiting.get(account) ?? [];
			if (next === undefined) running.set(account, (running.get(account) ?? 1) - 1);
			else {
				waiting.set(account, rest);
				next();
			}
		}
	};
}

/** `send`'s answer, asked again after the pause Microsoft names while it says there are too many calls. */
export async function retryWhileThrottled(send: () => Promise<Response>, signal?: AbortSignal): Promise<Response> {
	for (let tried = 1; ; tried++) {
		const response = await send();
		if (response.status !== 429 || tried === TRIES_MAX) return response;
		await response.body?.cancel();
		const named = Number(response.headers.get("retry-after"));
		const pause = named > 0 ? named * 1000 : 250 * 2 ** tried;
		await sleep(Math.min(pause, PAUSE_MS_MAX), undefined, signal === undefined ? {} : { signal });
	}
}
