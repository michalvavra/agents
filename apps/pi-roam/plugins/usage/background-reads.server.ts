// Reads that belong to the server, not to whoever asked: a page that asks and goes away (a phone locking) never cancels
// one, two that ask at once share it, and none runs past its time limit. A failure goes to the read's own `failed`, so
// it shows whoever is still there.

import {
	awaitWithContext,
	type Ctx,
	type PiRoamPrincipal,
	untilAborted,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";

type Context = Ctx<PiRoamPrincipal>;

/** A read, and what to do with its failure. `read`'s context ends at the limit: check it before keeping an answer. */
export type Read = {
	readonly read: (ctx: Context) => Promise<void>;
	readonly failed: (error: unknown, ctx: Context) => void;
};

export class BackgroundReads {
	readonly #limitMs: number;
	readonly #running = new Map<string, Promise<void>>();
	#own: Context | undefined;

	constructor(limitMs: number) {
		this.#limitMs = limitMs;
	}

	/** The live routine of the object that owns these reads: they run in its context and end with it. */
	readonly live = async (own: Context): Promise<void> => {
		this.#own = own;
		await untilAborted(own);
	};

	/** Runs `read` as `key`, or joins the one under way; waits for it no longer than `caller` stays. */
	run(key: string, read: Read, caller: Context): Promise<void> {
		let running = this.#running.get(key);
		if (running === undefined) {
			running = this.#settled(read, this.#own ?? caller).finally(() => this.#running.delete(key));
			this.#running.set(key, running);
		}
		return awaitWithContext(running, caller);
	}

	async #settled({ read, failed }: Read, own: Context): Promise<void> {
		const limit = new AbortController();
		const late = Promise.withResolvers<never>();
		const timer = setTimeout(() => {
			const error = new Error(`No answer within ${this.#limitMs / 1000} seconds.`);
			limit.abort(error);
			late.reject(error);
		}, this.#limitMs);
		try {
			await Promise.race([read(withAbortSignal(limit.signal, own) as Context), late.promise]);
		} catch (error) {
			// The plugin is going (an apply, a stop): not a failure of the read.
			if (own.abortSignal?.aborted !== true) failed(error, own);
		} finally {
			clearTimeout(timer);
		}
	}
}
