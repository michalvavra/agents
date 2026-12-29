// Provider stats from anywhere: a link right below the sidebar's Search, ending with the most used limit, and the sheet
// it opens over the page shown (a dialog on a desktop, a full sheet on a phone; Back closes it).

import { ButtonLink } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { MonitoringIcon, SheetFrame, useMessages, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { type ModalRouteProps, useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { type ProviderStatsId, ProviderStatsKind } from "./contract.ts";
import { ProviderStatsSheet, type StatsSection } from "./contract.web.ts";
import { alarmOf, highestUse } from "./format.ts";
import { messages } from "./messages.ts";
import { type HeldStats, KIND, STATS_READ, StatsPage } from "./stats-page.tsx";
import styles from "./stats-sheet.module.css";
import { useFreshSubscriptions } from "./subscriptions-section.tsx";

/** The sheet, at its piece of the address. */
export function StatsSheet({ route, close }: ModalRouteProps<StatsSection>) {
	const { t } = useMessages(messages);
	return (
		<SheetFrame onClose={close} title={t("title")}>
			<div className={styles.content}>
				<StatsPage route={route} />
			</div>
		</SheetFrame>
	);
}

/** The sidebar's link; nothing for a reader who has no Provider stats. */
export function SidebarLink() {
	const { t } = useMessages(messages);
	const href = useModalRouteHref();
	const things = useThings(PI_WORKSPACE, KIND);
	const thing = things.kind === "ready" ? things.rows.find((row) => !row.hidden)?.thing : undefined;
	if (thing === undefined) return null;
	return (
		<ButtonLink
			className={styles.link}
			data-provider-stats-link=""
			hierarchy="tertiary"
			href={href(ProviderStatsSheet)}
			iconStart={<MonitoringIcon />}
		>
			<span className={styles.name}>{t("title")}</span>
			<HighestLimit id={thing as ProviderStatsId} />
		</ButtonLink>
	);
}

function HighestLimit({ id }: { readonly id: ProviderStatsId }) {
	const hold = useThing(ProviderStatsKind, PI_WORKSPACE, id, STATS_READ);
	return hold.kind === "ready" ? <Highest held={hold.held} /> : null;
}

function Highest({ held }: { readonly held: HeldStats }) {
	const { t } = useMessages(messages);
	const { snapshot } = held.data;
	useFreshSubscriptions(snapshot, held.can.manage);
	const highest = highestUse(snapshot.reports);
	if (highest === undefined) return null;
	const percent = String(Math.round(highest));
	return (
		<span className={styles.limit} data-alarm={alarmOf(highest, undefined)} title={t("highest", percent)}>
			{percent}%
		</span>
	);
}
