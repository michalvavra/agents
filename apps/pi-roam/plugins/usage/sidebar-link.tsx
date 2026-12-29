// The link right below the sidebar's Search: it opens the sheet and ends with a ring of the limit chosen for it.

import { ButtonLink, Tooltip } from "@earendil-works/elanor-react";
import { MonitoringIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import type { SidebarLimit, UsageSnapshot } from "./contract.ts";
import { UsageSheet } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { shownLimit } from "./sidebar-limit.ts";
import styles from "./sidebar-link.module.css";
import { useCurrentMinute } from "./use-current-minute.ts";
import { useFreshSubscriptions } from "./use-fresh-figures.ts";
import { clampPercent, limitAlarm, limitPace } from "./usage-format.ts";
import { type UsageHeld, useUsageThing } from "./usage-hold.ts";
import { UsageRing } from "./usage-ring.tsx";

const LINK_READ = ["snapshot", "sidebarLimit"] as const;

/**
 * The sidebar's link; nothing for a reader who has no Usage, or while that isn't known. Where the hold failed it still
 * leads to the sheet, which says why.
 */
export function UsageSidebarLink() {
	const hold = useUsageThing(LINK_READ);
	switch (hold.kind) {
		case "loading":
		case "unavailable":
			return null;
		case "failed":
			return <UsageLinkButton />;
		case "ready": {
			const { snapshot, sidebarLimit } = hold.held.data;
			return <LimitLink chosen={sidebarLimit} manage={hold.held.can.manage} snapshot={snapshot} />;
		}
	}
}

/** The link with the ring of `chosen`, the figures kept fresh while the sidebar shows. */
export function LimitLink({
	snapshot,
	chosen,
	manage,
}: {
	readonly snapshot: UsageSnapshot;
	readonly chosen: SidebarLimit;
	readonly manage: UsageHeld["can"]["manage"];
}) {
	const { t, locale } = useMessages(messages);
	const now = useCurrentMinute();
	useFreshSubscriptions(snapshot, manage);
	const shown = shownLimit(snapshot.reports, chosen, { t, locale, now });
	if (shown === undefined) return <UsageLinkButton />;
	const { window, text } = shown;
	const used = clampPercent(window.usedPercent);
	const alarm = limitAlarm(used, limitPace(window, now));
	return <UsageLinkButton ring={{ percent: Math.round(used), alarm, label: text }} />;
}

/** The link itself. Its tooltip says whose limit the ring is, on the whole link so that the keyboard's focus shows it. */
function UsageLinkButton({ ring }: { readonly ring?: Parameters<typeof UsageRing>[0] }) {
	const { t } = useMessages(messages);
	const href = useModalRouteHref();
	return (
		<Tooltip.Root disabled={ring === undefined}>
			<Tooltip.Trigger
				render={
					<ButtonLink
						className={styles.link}
						data-usage-link=""
						hierarchy="tertiary"
						href={href(UsageSheet)}
						iconStart={<MonitoringIcon />}
					/>
				}
			>
				<span className={styles.name}>{t("title")}</span>
				{ring === undefined ? null : <UsageRing {...ring} />}
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner side="right">
					<Tooltip.Popup>{ring?.label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}
