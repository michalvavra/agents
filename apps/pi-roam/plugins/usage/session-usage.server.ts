// What Pi Roam's sessions used, read from their stores (`session-reader.server.ts`) when asked for. The last stats show
// at once, also after a restart, and stand while nothing can be read, beside why.

import { join } from "node:path";
import {
	type Ctx,
	epochNow,
	type FacetHost,
	method,
	NO_TIME,
	nul,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { type BackgroundRead, BackgroundReads, READ_LIMIT_MS, RETRY_AFTER_MS } from "./background-reads.server.ts";
import { RefreshSessions, SessionStats, type StatProblem } from "./contract.ts";
import { errorWords, FailureLog } from "./failure-log.server.ts";
import { loadListPrices } from "./list-prices.server.ts";
import { usagePlugin } from "./plugin.ts";
import { SavedValue } from "./saved-value.server.ts";
import { SessionReader } from "./session-reader.server.ts";
import { sessionStats } from "./session-stats.ts";
import { SubscriptionSources } from "./sources.ts";

const SAVING = "saving the session stats failed";

/** The sessions' last stats. */
export const SessionUsage = usagePlugin.local("sessions", {
	version: 1,
	params: {},
	members: { stats: SessionStats, refresh: method(RefreshSessions, nul()) },
});

/** Serves `SessionUsage`. */
export function serveSessionUsage(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SessionUsage, (_params, self) => {
		const { cacheDir, dataDir, home } = self.registry(ServerRuntime).value;
		const contributed = self.registry(SubscriptionSources);
		const saved = new SavedValue(join(cacheDir, usagePlugin.name, "sessions.json"), SessionStats);
		const state = self.writable<SessionStats>({ checkedAt: NO_TIME, today: "", ranges: [], days: [], problems: [] });
		const reads = new BackgroundReads(READ_LIMIT_MS);
		const log = new FailureLog();
		let reader: SessionReader | undefined;
		let failedAt = 0;
		self.onLive(reads.live);
		self.open(
			async () => {
				const before = await saved.read();
				// What was read meanwhile is newer.
				if (before !== undefined && state.value.checkedAt === NO_TIME) state.set(before);
			},
			() => {},
		);

		/** Its price lists load with the first read; without them the stats still count everything else. */
		const openedReader = async (ctx: Ctx<PiRoamPrincipal>): Promise<SessionReader> => {
			const priceOf = await loadListPrices().catch((error: unknown) => {
				log.failed("loading the price lists failed", error, ctx);
				return () => 0;
			});
			return new SessionReader(dataDir, home, priceOf);
		};
		/** Nothing could be read: the last stats stand, beside why. */
		const keepWith = (problems: readonly StatProblem[]): void => {
			failedAt = Date.now();
			const { checkedAt } = state.value;
			// Never read before: read now, or the page would stay at "Loading…" instead of saying why.
			state.set({
				...state.value,
				problems: [...problems],
				checkedAt: checkedAt === NO_TIME ? epochNow() : checkedAt,
			});
		};
		const readSessions: BackgroundRead = {
			read: async (ctx) => {
				reader ??= await openedReader(ctx);
				const { answers, problems, failures } = await reader.read(ctx.abortSignal);
				const failing = new Set<string>();
				for (const { reading, error } of failures) {
					const what = `reading the session stats in ${reading} failed`;
					log.failed(what, error, ctx);
					failing.add(what);
				}
				log.keepOnly(failing);
				if (problems.some(({ what }) => what === "all")) {
					keepWith(problems);
					return;
				}
				const flat = new Set(
					contributed.value.filter(({ billing }) => billing === "subscription").map(({ id }) => id),
				);
				const billed = answers.map((answer) => ({ ...answer, covered: flat.has(answer.provider) }));
				failedAt = 0;
				state.set({ ...sessionStats(billed, problems, new Date()), checkedAt: epochNow() });
				saved.write(state.value).then(
					() => log.worked(SAVING),
					(error: unknown) => log.failed(SAVING, error, ctx),
				);
			},
			failed: (error, ctx) => {
				log.failed("reading the session stats failed", error, ctx);
				keepWith([{ what: "all", count: 0, detail: errorWords(error) }]);
			},
		};
		return {
			stats: self.derive([state], ([stats]) => stats),
			refresh: async ({ maxAge }, ctx) => {
				const now = Date.now();
				const isYoung =
					maxAge !== undefined && (now - failedAt < RETRY_AFTER_MS || now - state.value.checkedAt < maxAge);
				if (!isYoung) await reads.run("sessions", readSessions, ctx);
				return null;
			},
		};
	});
}
