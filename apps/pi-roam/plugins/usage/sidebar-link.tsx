// The link right below the sidebar's Search: it opens the sheet and ends with a ring of the limit chosen for it. The ring's
// arc is how much is used, clockwise from the top, the number in it the percentage.

import { ButtonLink, Tooltip } from "@earendil-works/elanor-react";
import { MonitoringIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import type { SidebarLimit, UsageSnapshot } from "./contract.ts";
import { UsageSheet } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { shownLimit } from "./sidebar-limit.ts";
import styles from "./sidebar-link.module.css";
import { clampPercent, limitAlarm, type LimitAlarm, limitPace } from "./usage-format.ts";
import { type UsageHeld, useUsageThing } from "./usage-hold.ts";
import { useCurrentMinute } from "./use-current-minute.ts";
import { useFreshSubscriptions } from "./use-fresh-figures.ts";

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

/** The ring's box, its stroke and its radius, in the drawing's own units; the size on the page is CSS's. */
const BOX = 28;
const STROKE = 2.5;
const RADIUS = (BOX - STROKE) / 2;
/** What a round cap adds at each end of the arc, in percent of the circle. */
const CAP = (STROKE / 2 / (2 * Math.PI * RADIUS)) * 100;

/** The ring of `percent` (0 to 100, whole), named `label` as a picture is: the number in it is never read out too. */
function UsageRing({
	percent,
	alarm,
	label,
}: {
	readonly percent: number;
	readonly alarm: LimitAlarm;
	readonly label: string;
}) {
	const circle = { cx: BOX / 2, cy: BOX / 2, r: RADIUS, pathLength: 100 };
	// The caps count as used, or 97% would close the ring as 100% does.
	const start = Math.min(CAP, percent / 2);
	const length = percent - 2 * start;
	return (
		<svg aria-label={label} className={styles.ring} data-alarm={alarm} role="img" viewBox={`0 0 ${BOX} ${BOX}`}>
			<circle {...circle} className={styles.track} strokeWidth={STROKE} />
			{percent === 0 ? null : (
				<circle
					{...circle}
					className={styles.arc}
					strokeDasharray={percent === 100 ? undefined : `${length} 100`}
					strokeDashoffset={percent === 100 ? undefined : -start}
					strokeWidth={STROKE}
				/>
			)}
			<text aria-hidden className={styles.number} data-wide={percent === 100 ? "" : undefined} x="50%" y="50%">
				{percent}
			</text>
		</svg>
	);
}
