// Usage on the server: the registry of sources, the subscriptions' readings, the sessions' stats, and the one thing that
// serves both. Nothing is read until a page or an agent asks.

import { defineFacet, NO_TIME } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { RETRY_AFTER_MS } from "./background-reads.server.ts";
import { UsageOverviewKind } from "./contract.ts";
import { SessionUsage, serveSessionUsage } from "./session-usage.server.ts";
import { SubscriptionSources } from "./sources.ts";
import { SubscriptionReadings, serveSubscriptionReadings } from "./subscription-readings.server.ts";

export default defineFacet((host) => {
	host.serve(SubscriptionSources, { compose: (table) => table.flatMap(({ value }) => value) });
	serveSubscriptionReadings(host);
	serveSessionUsage(host);
	thingServer(host, UsageOverviewKind, {
		implement: ({ self }) => {
			const subscriptions = self.get(SubscriptionReadings, {});
			const sessions = self.get(SessionUsage, {});
			return {
				snapshot: () => subscriptions.snapshot,
				sessions: () => sessions.stats,
				// An agent gets figures at once, also where no page has asked for any yet.
				usage: async (_args, ctx) => {
					if (subscriptions.snapshot.value.reports.some(({ checkedAt }) => checkedAt === NO_TIME))
						await subscriptions.refresh({ maxAge: RETRY_AFTER_MS }, ctx);
					return subscriptions.snapshot.value;
				},
				refresh: (args, ctx) => subscriptions.refresh(args, ctx),
				refreshSessions: (args, ctx) => sessions.refresh(args, ctx),
			};
		},
	});
});
