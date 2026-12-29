// The subscriptions' last readings, from every source in `SubscriptionSources` and Radius's prepaid balance. They are
// read when asked for, never on their own: nobody looking costs nothing. What was read last shows at once, also after a
// restart, and a failed read keeps the last good figures and says why beside them.

import { join } from "node:path";
import {
	arr,
	type Ctx,
	epochNow,
	type FacetHost,
	method,
	NO_TIME,
	nul,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { RadiusAccess, type RadiusAccessValue } from "@earendil-works/pi-roam/v1/server/radius";
import { BackgroundReads, READ_LIMIT_MS, RETRY_AFTER_MS } from "./background-reads.server.ts";
import { RefreshSubscriptions, UsageReport, UsageSnapshot } from "./contract.ts";
import { errorWords, FailureLog } from "./failure-log.server.ts";
import { usagePlugin } from "./plugin.ts";
import { radiusSource } from "./radius-source.server.ts";
import { SavedValue } from "./saved-value.server.ts";
import { type SubscriptionSource, SubscriptionSources } from "./sources.ts";

const SAVING = "saving the subscriptions failed";

/** Every subscription as last read. */
export const SubscriptionReadings = usagePlugin.local("subscriptions", {
	version: 1,
	params: {},
	members: { snapshot: UsageSnapshot, refresh: method(RefreshSubscriptions, nul()) },
});

/** Radius first, then the providers in plugin order. */
function allSources(
	access: RadiusAccessValue | undefined,
	contributed: readonly SubscriptionSource[],
): readonly SubscriptionSource[] {
	const radius = radiusSource(access);
	return radius === undefined ? contributed : [radius, ...contributed];
}

/** `source` with its last figures, or as one not read yet: the page has a row for it from the start. */
function reportOf({ id, title, manageUrl }: SubscriptionSource, read: readonly UsageReport[]): UsageReport {
	const last = read.find((report) => report.id === id);
	return {
		windows: [],
		checkedAt: NO_TIME,
		...last,
		id,
		title,
		// It goes into a link: any other scheme could run code.
		...(manageUrl?.startsWith("https://") === true ? { manageUrl } : {}),
	};
}

/** Serves `SubscriptionReadings`. */
export function serveSubscriptionReadings(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SubscriptionReadings, (_params, self) => {
		const contributed = self.registry(SubscriptionSources);
		const radius = self.registry(RadiusAccess);
		const { cacheDir } = self.registry(ServerRuntime).value;
		const saved = new SavedValue(join(cacheDir, usagePlugin.name, "subscriptions.json"), arr(UsageReport));
		const kept = self.writable<readonly UsageReport[]>([]);
		const reads = new BackgroundReads(READ_LIMIT_MS);
		const log = new FailureLog();
		const failedAt = new Map<string, number>();
		self.onLive(reads.live);
		self.open(
			async () => {
				const before = (await saved.read()) ?? [];
				// What was read meanwhile is newer.
				const old = before.filter(({ id }) => !kept.value.some((report) => report.id === id));
				if (old.length > 0) kept.set([...old, ...kept.value]);
			},
			() => {},
		);

		const keep = (report: UsageReport, ctx: Ctx<PiRoamPrincipal>): void => {
			kept.set([...kept.value.filter(({ id }) => id !== report.id), report]);
			saved.write([...kept.value]).then(
				() => log.worked(SAVING),
				(error: unknown) => log.failed(SAVING, error, ctx),
			);
		};
		const readSource = (source: SubscriptionSource, caller: Ctx<PiRoamPrincipal>): Promise<void> => {
			const { id, title } = source;
			const what = `reading the usage of ${id} failed`;
			return reads.run(
				id,
				{
					read: async (ctx) => {
						const reading = await source.read(ctx);
						// Past its limit it has been reported as failed: a late answer must not contradict that.
						ctx.abortSignal?.throwIfAborted();
						failedAt.delete(id);
						keep({ ...reading, id, title, checkedAt: epochNow() }, ctx);
						log.worked(what);
					},
					failed: (error, ctx) => {
						failedAt.set(id, Date.now());
						log.failed(what, error, ctx);
						const last = kept.value.find((report) => report.id === id);
						keep({ windows: [], checkedAt: NO_TIME, ...last, id, title, error: errorWords(error) }, ctx);
					},
				},
				caller,
			);
		};
		/** Whether to read `id` again for one who takes figures up to `maxAge` old (left out: always). */
		const isDue = (id: string, maxAge: number | undefined): boolean => {
			if (maxAge === undefined) return true;
			if (Date.now() - (failedAt.get(id) ?? 0) < RETRY_AFTER_MS) return false;
			return Date.now() - (kept.value.find((report) => report.id === id)?.checkedAt ?? NO_TIME) >= maxAge;
		};
		return {
			snapshot: self.derive([contributed, radius, kept], ([sources, access, read]) => {
				const reports = allSources(access, sources).map((source) => reportOf(source, read));
				const newest = reports.reduce((at, { checkedAt }) => (checkedAt > at ? checkedAt : at), NO_TIME);
				return { reports, checkedAt: newest };
			}),
			refresh: async ({ source: only, maxAge }, ctx) => {
				const asked = allSources(radius.value, contributed.value).filter(
					({ id }) => (only === undefined || id === only) && isDue(id, maxAge),
				);
				await Promise.all(asked.map((source) => readSource(source, ctx)));
				return null;
			},
		};
	});
}
