// Usage on the server: the registry of sources, the subscriptions' readings, the sessions' stats, and the one thing that
// serves both. Nothing is read until a page or an agent asks.

import { defineFacet, NO_TIME } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { RETRY_AFTER_MS } from "./background-reads.server.ts";
import { DEFAULT_SIDEBAR_LIMIT, SidebarLimit, UsageOverviewKind } from "./contract.ts";
import { usagePlugin } from "./plugin.ts";
import { SessionUsage, serveSessionUsage } from "./session-usage.server.ts";
import { SubscriptionSources } from "./sources.ts";
import { SubscriptionReadings, serveSubscriptionReadings } from "./subscription-readings.server.ts";

/** The limit the sidebar shows, one for the Pi. */
const SidebarLimitValue = usagePlugin.thingValue(UsageOverviewKind, "sidebar-limit", {
	version: 1,
	schema: SidebarLimit,
	empty: DEFAULT_SIDEBAR_LIMIT,
});

export default defineFacet((host) => {
	host.serve(SubscriptionSources, { compose: (table) => table.flatMap(({ value }) => value) });
	serveSubscriptionReadings(host);
	serveSessionUsage(host);
	thingServer(host, UsageOverviewKind, {
		values: [SidebarLimitValue],
		implement: ({ thing, self }) => {
			const subscriptions = self.get(SubscriptionReadings, {});
			const sessions = self.get(SessionUsage, {});
			const sidebarLimit = SidebarLimitValue.at(self, thing);
			return {
				snapshot: () => subscriptions.snapshot,
				sessions: () => sessions.stats,
				// An agent gets figures at once, also where no page has asked for any yet.
				usage: async (_args, ctx) => {
					if (subscriptions.snapshot.value.reports.some(({ checkedAt }) => checkedAt === NO_TIME))
						await subscriptions.refresh({ maxAge: RETRY_AFTER_MS }, ctx);
					return subscriptions.snapshot.value;
				},
				sidebarLimit: () => sidebarLimit.value,
				// Whatever it names: a limit that isn't reported now may be again.
				setSidebarLimit: ({ limit }, ctx) => sidebarLimit.update(() => limit, ctx),
				refresh: (args, ctx) => subscriptions.refresh(args, ctx),
				refreshSessions: (args, ctx) => sessions.refresh(args, ctx),
			};
		},
	});
});
