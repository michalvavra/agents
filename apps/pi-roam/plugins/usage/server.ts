// Usage on the server: the registry of sources, the subscriptions' readings, the sessions' stats, and the one thing that
// serves both. Nothing is read until a page or an agent asks.
// roam-test: keeps no state (but the last readings, which no page case counts on)

import { defineFacet, NO_TIME } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { RETRY_AFTER_MS } from "./background-reads.server.ts";
import {
	DEFAULT_MODEL_PREFERENCES,
	DEFAULT_SIDEBAR_LIMIT,
	ModelPreferences,
	SidebarLimit,
	UsageOverviewKind,
} from "./contract.ts";
import { editPreferences, withReportedGroups } from "./model-preferences.ts";
import { figuresOfV1, plainSnapshot, snapshotOfV2 } from "./plain-snapshot.ts";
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

/** Which models agents are to use, one for the Pi: the limit groups someone has placed, in their order. */
const ModelPreferencesValue = usagePlugin.thingValue(UsageOverviewKind, "model-preferences", {
	version: 1,
	schema: ModelPreferences,
	empty: DEFAULT_MODEL_PREFERENCES,
});

export default defineFacet((host) => {
	host.serve(SubscriptionSources, { compose: (table) => table.flatMap(({ value }) => value) });
	serveSubscriptionReadings(host);
	serveSessionUsage(host);
	thingServer(host, UsageOverviewKind, {
		values: [SidebarLimitValue, ModelPreferencesValue],
		accepts: {
			1: {
				state: { snapshot: (snapshot) => figuresOfV1(plainSnapshot(snapshot, Date.now())) },
				methods: { usage: { result: figuresOfV1 } },
			},
			2: { state: { snapshot: snapshotOfV2 }, methods: { usage: { result: figuresOfV1 } } },
		},
		implement: ({ thing, self }) => {
			const subscriptions = self.get(SubscriptionReadings, {});
			const sessions = self.get(SessionUsage, {});
			const sidebarLimit = SidebarLimitValue.at(self, thing);
			const preferences = ModelPreferencesValue.at(self, thing);
			return {
				snapshot: () => subscriptions.snapshot,
				sessions: () => sessions.stats,
				// An agent gets figures at once, also where no page has asked for any yet.
				usage: async (_args, ctx) => {
					if (subscriptions.snapshot.value.reports.some(({ checkedAt }) => checkedAt === NO_TIME))
						await subscriptions.refresh({ maxAge: RETRY_AFTER_MS }, ctx);
					return plainSnapshot(subscriptions.snapshot.value, Date.now());
				},
				sidebarLimit: () => sidebarLimit.value,
				// Whatever it names: a limit that isn't reported now may be again.
				setSidebarLimit: ({ limit }, ctx) => sidebarLimit.update(() => limit, ctx),
				modelPreferences: () =>
					self.derive([preferences.value, subscriptions.snapshot], ([saved, { reports }]) =>
						withReportedGroups(saved, reports),
					),
				// The change is made to what its author saw: the first one also saves where everything else stands.
				editModelPreferences: ({ edit }, ctx) =>
					preferences.update(
						(saved) =>
							edit.kind === "enable"
								? editPreferences(saved, edit)
								: editPreferences(withReportedGroups(saved, subscriptions.snapshot.value.reports), edit),
						ctx,
					),
				refresh: (args, ctx) => subscriptions.refresh(args, ctx),
				refreshSessions: (args, ctx) => sessions.refresh(args, ctx),
			};
		},
	});
});
