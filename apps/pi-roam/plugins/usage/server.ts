// Provider stats on the server: the subscriptions, read from every source in `SubscriptionSources` and Radius's prepaid
// balance; and what the sessions used, read from their stores (`session-reader.server.ts`). Nothing is read until a page
// or an agent asks. What was read last shows at once, also after a restart (`saved-value.server.ts`), while newer figures
// are read in the background (`background-reads.server.ts`). A failed read keeps the last good figures and says so.

import { join } from "node:path";
import {
	arr,
	type Ctx,
	defineFacet,
	type EpochMs,
	epochNow,
	method,
	nul,
	num,
	obj,
	opt,
	type PiRoamPrincipal,
	reportError,
	str,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { RadiusAccess } from "@earendil-works/pi-roam/v1/server/radius";
import { BackgroundReads } from "./background-reads.server.ts";
import { ProviderStatsKind, SessionStats, type SubscriptionSource, UsageReport, UsageSnapshot } from "./contract.ts";
import { listPrices } from "./list-prices.server.ts";
import { providerStatsPlugin } from "./plugin.ts";
import { radiusSource } from "./radius-source.server.ts";
import { SavedValue } from "./saved-value.server.ts";
import { SessionReader, words } from "./session-reader.server.ts";
import { sessionStats } from "./session-stats.ts";
import { SubscriptionSources } from "./sources.ts";

/** After a failed read, how long until a page's own asking (not a person's Refresh) tries again. */
const RETRY_MS = 60 * 1000;
/** How long one provider, or all session files, may take. */
const LIMIT_MS = 45 * 1000;
const NEVER = 0 as EpochMs;

/** The subscriptions' last readings. They are read when asked for, never on their own: nobody looking costs nothing. */
const Subscriptions = providerStatsPlugin.local("subscriptions", {
	version: 1,
	params: {},
	members: {
		snapshot: UsageSnapshot,
		refresh: method(obj({ source: opt(str()), maxAge: opt(num()) }), nul()),
	},
});

/** The sessions' last stats, read when asked for. */
const Sessions = providerStatsPlugin.local("sessions", {
	version: 1,
	params: {},
	members: { stats: SessionStats, refresh: method(obj({ maxAge: opt(num()) }), nul()) },
});

/** Logs a failure once, and again only after what it names worked or failed another way. */
class FailureLog {
	readonly #said = new Map<string, string>();

	failed(what: string, error: unknown, ctx: Ctx<PiRoamPrincipal>): void {
		const why = words(error);
		if (this.#said.get(what) === why) return;
		this.#said.set(what, why);
		reportError(`${providerStatsPlugin.name}: ${what}`, error, ctx);
	}

	worked(what: string): void {
		this.#said.delete(what);
	}

	/** Forgets every failure but those of `failing`. */
	only(failing: ReadonlySet<string>): void {
		for (const what of this.#said.keys()) if (!failing.has(what)) this.#said.delete(what);
	}
}

/** Radius first, then the providers in plugin order. */
function sourcesOf(access: unknown, contributed: readonly SubscriptionSource[]): readonly SubscriptionSource[] {
	const own = radiusSource(access);
	return own === undefined ? contributed : [own, ...contributed];
}

/** `address` if it is a web page's: it goes into a link. */
function webPage(address: string | undefined): string | undefined {
	return address?.startsWith("https://") === true ? address : undefined;
}

export default defineFacet((host) => {
	host.serve(SubscriptionSources, { compose: (table) => table.flatMap(({ value }) => value) });

	host.serve(Subscriptions, (_params, self) => {
		const contributed = self.registry(SubscriptionSources);
		const radius = self.registry(RadiusAccess);
		const { cacheDir } = self.registry(ServerRuntime).value;
		const saved = new SavedValue(join(cacheDir, providerStatsPlugin.name, "subscriptions.json"), arr(UsageReport));
		const kept = self.writable<readonly UsageReport[]>([]);
		const reads = new BackgroundReads(LIMIT_MS);
		const log = new FailureLog();
		const failedAt = new Map<string, number>();
		self.onLive(reads.live);
		self.open(
			async () => {
				const before = (await saved.read()) ?? [];
				// What was read meanwhile is newer.
				const old = before.filter(({ id }) => !kept.value.some((one) => one.id === id));
				if (old.length > 0) kept.set([...old, ...kept.value]);
			},
			() => {},
		);

		const put = (report: UsageReport, ctx: Ctx<PiRoamPrincipal>): void => {
			kept.set([...kept.value.filter(({ id }) => id !== report.id), report]);
			const what = "saving the subscriptions failed";
			saved.write([...kept.value]).then(
				() => log.worked(what),
				(error: unknown) => log.failed(what, error, ctx),
			);
		};
		/** Reads `source` again; a failure keeps the last figures and says why beside them. */
		const check = async (source: SubscriptionSource, ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			const { id, title } = source;
			const what = `reading the usage of ${id} failed`;
			const read = async (own: Ctx<PiRoamPrincipal>) => {
				const reading = await source.read(own);
				own.abortSignal?.throwIfAborted();
				put({ ...reading, id, title, checkedAt: epochNow() }, own);
				failedAt.delete(id);
				log.worked(what);
			};
			const failed = (error: unknown, own: Ctx<PiRoamPrincipal>) => {
				failedAt.set(id, Date.now());
				log.failed(what, error, own);
				const before = kept.value.find((report) => report.id === id);
				put({ windows: [], checkedAt: NEVER, ...before, id, title, error: words(error) }, own);
			};
			await reads.run(id, { read, failed }, ctx);
		};
		const due = (id: string, maxAge: number | undefined): boolean => {
			if (maxAge === undefined) return true;
			if (Date.now() - (failedAt.get(id) ?? 0) < RETRY_MS) return false;
			return Date.now() - (kept.value.find((report) => report.id === id)?.checkedAt ?? 0) >= maxAge;
		};
		return {
			// Every provider there is now, also one not read yet: the page has its rows from the start, whenever its plugin
			// came.
			snapshot: self.derive([contributed, radius, kept], ([others, access, reports]) => {
				const listed = sourcesOf(access, others).map((source): UsageReport => {
					const { id, title } = source;
					const manageUrl = webPage(source.manageUrl);
					const report = reports.find((one) => one.id === id);
					const said = { id, title, ...(manageUrl === undefined ? {} : { manageUrl }) };
					return { windows: [], checkedAt: NEVER, ...report, ...said };
				});
				const newest = listed.reduce((at, { checkedAt }) => (checkedAt > at ? checkedAt : at), NEVER);
				return { reports: listed, checkedAt: newest };
			}),
			refresh: async ({ source: only, maxAge }, ctx) => {
				const all = sourcesOf(radius.value, contributed.value);
				const asked = all.filter(({ id }) => (only === undefined || id === only) && due(id, maxAge));
				await Promise.all(asked.map((source) => check(source, ctx)));
				return null;
			},
		};
	});

	host.serve(Sessions, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const contributed = self.registry(SubscriptionSources);
		const path = join(runtime.value.cacheDir, providerStatsPlugin.name, "sessions.json");
		const saved = new SavedValue(path, SessionStats);
		const state = self.writable<SessionStats>({ checkedAt: NEVER, today: "", ranges: [], days: [], problems: [] });
		const reads = new BackgroundReads(LIMIT_MS);
		const log = new FailureLog();
		let reader: SessionReader | undefined;
		let failedAt = 0;
		self.onLive(reads.live);
		self.open(
			async () => {
				const before = await saved.read();
				if (before !== undefined && state.value.checkedAt === NEVER) state.set(before);
			},
			() => {},
		);

		/** Nothing could be read: the last stats stand, beside why. */
		const problem = (problems: SessionStats["problems"]): void => {
			failedAt = Date.now();
			const { checkedAt } = state.value;
			state.set({ ...state.value, problems, checkedAt: checkedAt === NEVER ? epochNow() : checkedAt });
		};
		const read = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			if (reader === undefined) {
				// Without the price lists the stats still count everything else.
				const priceOf = await listPrices().catch((error: unknown) => {
					log.failed("loading the price lists failed", error, ctx);
					return () => 0;
				});
				reader = new SessionReader(runtime.value.dataDir, runtime.value.home, priceOf);
			}
			const { answers, problems, failures } = await reader.read(ctx.abortSignal);
			const whats = failures.map((failure) => {
				const what = `reading the session stats in ${failure.reading} failed`;
				log.failed(what, failure.error, ctx);
				return what;
			});
			log.only(new Set(whats));
			if (problems.some(({ what }) => what === "all")) {
				problem([...problems]);
				return;
			}
			const flat = new Set(
				contributed.value.filter(({ billing }) => billing === "subscription").map(({ id }) => id),
			);
			const billed = answers.map((answer) => ({ ...answer, covered: flat.has(answer.provider) }));
			failedAt = 0;
			state.set({ ...sessionStats(billed, problems, new Date()), checkedAt: epochNow() });
			const what = "saving the session stats failed";
			saved.write(state.value).then(
				() => log.worked(what),
				(error: unknown) => log.failed(what, error, ctx),
			);
		};
		const failed = (error: unknown, ctx: Ctx<PiRoamPrincipal>): void => {
			log.failed("reading the session stats failed", error, ctx);
			problem([{ what: "all", count: 0, detail: words(error) }]);
		};
		return {
			stats: self.derive([state], ([now]) => now),
			refresh: async ({ maxAge }, ctx) => {
				const now = Date.now();
				const young = maxAge !== undefined && (now - failedAt < RETRY_MS || now - state.value.checkedAt < maxAge);
				if (!young) await reads.run("sessions", { read, failed }, ctx);
				return null;
			},
		};
	});

	thingServer(host, ProviderStatsKind, {
		implement: ({ self }) => {
			const subscriptions = self.get(Subscriptions, {});
			const sessions = self.get(Sessions, {});
			return {
				snapshot: () => subscriptions.snapshot,
				sessions: () => sessions.stats,
				usage: async (_args, ctx) => {
					if (subscriptions.snapshot.value.reports.some(({ checkedAt }) => checkedAt === NEVER))
						await subscriptions.refresh({ maxAge: RETRY_MS }, ctx);
					return subscriptions.snapshot.value;
				},
				refresh: (args, ctx) => subscriptions.refresh(args, ctx),
				refreshSessions: (args, ctx) => sessions.refresh(args, ctx),
			};
		},
	});
});
