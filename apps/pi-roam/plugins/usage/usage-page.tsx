// The Usage page: Subscriptions and Sessions as tabs, the same in the sheet and in a session's tab.

import { Tabs, Text } from "@earendil-works/elanor-react";
import { ErrorLine, useMessages, type ViewRoute } from "@earendil-works/pi-roam/v1/web";
import type { UsageSection } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { SessionsSection } from "./sessions-section.tsx";
import { SubscriptionsSection } from "./subscriptions-section.tsx";
import { type UsageHeld, useUsageThing } from "./usage-hold.ts";
import styles from "./usage-page.module.css";

/** What the page reads from the start; the sessions' stats and the sidebar's limit only where they show. */
const PAGE_READ = ["snapshot"] as const;

/** The page, in a session's tab or the sheet: it finds the one Usage thing by itself. */
export function UsagePageView({ route }: { readonly route: ViewRoute<UsageSection> }) {
	const { t } = useMessages(messages);
	const hold = useUsageThing(PAGE_READ);
	switch (hold.kind) {
		case "loading":
			return <Text className={styles.page}>{t("loading")}</Text>;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "unavailable":
			return <Text className={styles.page}>{t("notHere")}</Text>;
		case "ready":
			return <UsageTabs held={hold.held} route={route} />;
	}
}

/** The two sections; Sessions only for a reader who may see them, whatever the address says. */
function UsageTabs({ held, route }: { readonly held: UsageHeld; readonly route: ViewRoute<UsageSection> }) {
	const { t } = useMessages(messages);
	const { stats } = held.can;
	const shown = stats === undefined ? "subscriptions" : route.value;
	return (
		<div className={styles.page} data-usage-section={shown}>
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
