// The Provider stats page: Subscriptions and Sessions as tabs, the same in the sheet and in a session's tab.

import { Tabs, Text } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type ThingViewProps,
	useMessages,
	useThing,
	useThings,
	type ViewRoute,
} from "@earendil-works/pi-roam/v1/web";
import { type ProviderStatsId, ProviderStatsKind } from "./contract.ts";
import type { StatsSection } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { SessionsSection } from "./sessions-section.tsx";
import styles from "./stats.module.css";
import { SubscriptionsSection } from "./subscriptions-section.tsx";

/** What the page reads of the thing from the start; the sessions' stats only while they show. */
export const STATS_READ = ["snapshot"] as const;

type ViewProps = ThingViewProps<typeof ProviderStatsKind, typeof STATS_READ, StatsSection>;
/** The thing as the page holds it. */
export type HeldStats = ViewProps["held"];

export const KIND = { kind: ProviderStatsKind } as const;

/** The page, in a session's tab or the sheet: it finds the one thing, in Global. */
export function StatsPage({ route }: { readonly route: ViewRoute<StatsSection> }) {
	const { t } = useMessages(messages);
	const things = useThings(PI_WORKSPACE, KIND);
	if (things.kind === "loading") return <Text className={styles.page}>{t("loading")}</Text>;
	if (things.kind === "failed") return <ErrorLine text={things.error} />;
	const thing = things.kind === "ready" ? things.rows.find((row) => !row.hidden)?.thing : undefined;
	if (thing === undefined) return <Text className={styles.page}>{t("notHere")}</Text>;
	return <Found id={thing as ProviderStatsId} route={route} />;
}

function Found({ id, route }: { readonly id: ProviderStatsId; readonly route: ViewRoute<StatsSection> }) {
	const { t } = useMessages(messages);
	const hold = useThing(ProviderStatsKind, PI_WORKSPACE, id, STATS_READ);
	switch (hold.kind) {
		case "loading":
			return <Text className={styles.page}>{t("loading")}</Text>;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "unavailable":
			return <Text className={styles.page}>{t("notHere")}</Text>;
		case "ready":
			return <Page held={hold.held} route={route} />;
	}
}

function Page({ held, route }: { readonly held: HeldStats; readonly route: ViewRoute<StatsSection> }) {
	const { t } = useMessages(messages);
	const stats = held.can.stats;
	const shown = stats === undefined ? "subscriptions" : route.value;
	return (
		<div className={styles.page} data-provider-stats={shown}>
			<Tabs.Root
				className={styles.tabs}
				onValueChange={(value) => route.replace(value === "sessions" ? "sessions" : "subscriptions")}
				value={shown}
			>
				<Tabs.List aria-label={t("title")}>
					<Tabs.Tab value="subscriptions">{t("subscriptions")}</Tabs.Tab>
					{stats === undefined ? null : <Tabs.Tab value="sessions">{t("sessions")}</Tabs.Tab>}
					<Tabs.Indicator />
				</Tabs.List>
				<Tabs.Panel value="subscriptions">
					<SubscriptionsSection held={held} />
				</Tabs.Panel>
				{stats === undefined ? null : (
					<Tabs.Panel value="sessions">
						<SessionsSection reports={held.data.snapshot.reports} stats={stats} />
					</Tabs.Panel>
				)}
			</Tabs.Root>
		</div>
	);
}
