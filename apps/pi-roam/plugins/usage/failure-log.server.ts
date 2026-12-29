// Failures in the server's log, once each: a page asks every few minutes, and the same failure each time would bury
// everything else there.

import { type Ctx, type PiRoamPrincipal, reportError } from "@earendil-works/pi-roam/v1";
import { usagePlugin } from "./plugin.ts";

/** What went wrong in words, whatever was thrown. */
export function errorWords(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Logs a failure once, and again only after what it names worked or failed another way. */
export class FailureLog {
	readonly #said = new Map<string, string>();

	/** Logs that `what` failed, unless the last failure of it said the same. */
	failed(what: string, error: unknown, ctx: Ctx<PiRoamPrincipal>): void {
		const why = errorWords(error);
		if (this.#said.get(what) === why) return;
		this.#said.set(what, why);
		reportError(`${usagePlugin.name}: ${what}`, error, ctx);
	}

	/** `what` worked: its next failure is logged again. */
	worked(what: string): void {
		this.#said.delete(what);
	}

	/** Forgets every failure but those of `failing`. */
	keepOnly(failing: ReadonlySet<string>): void {
		for (const what of this.#said.keys()) if (!failing.has(what)) this.#said.delete(what);
	}
}
