// The link right below the sidebar's Search: it opens the sheet and ends with the most used limit.

import { ButtonLink } from "@earendil-works/elanor-react";
import { MonitoringIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { UsageSheet } from "./contract.web.ts";
import { messages } from "./messages.ts";
import styles from "./sidebar-link.module.css";
import { useFreshSubscriptions } from "./use-fresh-figures.ts";
import { highestLimit, limitAlarm } from "./usage-format.ts";
import { type UsageHeld, useUsageThing } from "./usage-hold.ts";

/**
 * The sidebar's link; nothing for a reader who has no Usage, or while that isn't known. Where the hold failed it still
 * leads to the sheet, which says why.
 */
export function UsageSidebarLink() {
	const { t } = useMessages(messages);
	const href = useModalRouteHref();
	const hold = useUsageThing();
	if (hold.kind === "loading" || hold.kind === "unavailable") return null;
	return (
		<ButtonLink
			className={styles.link}
			data-usage-link=""
			hierarchy="tertiary"
			href={href(UsageSheet)}
			iconStart={<MonitoringIcon />}
		>
			<span className={styles.name}>{t("title")}</span>
			{hold.kind === "ready" ? <HighestLimit held={hold.held} /> : null}
		</ButtonLink>
	);
}

/** The most used limit of all subscriptions, kept fresh while the sidebar shows; nothing where none reports one. */
export function HighestLimit({ held }: { readonly held: UsageHeld }) {
	const { t } = useMessages(messages);
	const { snapshot } = held.data;
	useFreshSubscriptions(snapshot, held.can.manage);
	const highest = highestLimit(snapshot.reports);
	if (highest === undefined) return null;
	const percent = String(Math.round(highest));
	return (
		<span className={styles.limit} data-alarm={limitAlarm(highest)} title={t("highest", percent)}>
			{percent}%
		</span>
	);
}
