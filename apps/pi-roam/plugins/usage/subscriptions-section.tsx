// The Subscriptions tab: one grid over all providers, so names, bars, percentages, resets, refresh buttons and the links to
// the providers' own pages line up.

import { Meter, Notice, Tooltip } from "@earendil-works/elanor-react";
import { OpenInNewIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { BillingLabel } from "./billing-label.tsx";
import type { UsageReport, UsageWindow } from "./contract.ts";
import { messages } from "./messages.ts";
import { QuietNote } from "./quiet-note.tsx";
import { RefreshButton } from "./refresh-button.tsx";
import styles from "./subscriptions-section.module.css";
import {
	clampPercent,
	type FigureLine,
	formatCredit,
	formatDuration,
	limitAlarm,
	limitPace,
	limitPeriodName,
	orderLimits,
} from "./usage-format.ts";
import type { UsageHeld } from "./usage-hold.ts";
import { TooltipText, UsageTooltip, type UsageTooltipHandle, useUsageTooltip } from "./usage-tooltip.tsx";
import { useCurrentMinute } from "./use-current-minute.ts";
import { useFreshSubscriptions } from "./use-fresh-figures.ts";
import { useLimitResetsText } from "./use-limit-resets-text.ts";

/** Every subscription with its limits or its credit, read again while it shows. */
export function SubscriptionsSection({ held }: { readonly held: UsageHeld }) {
	const { t } = useMessages(messages);
	const tooltip = useUsageTooltip();
	const { snapshot } = held.data;
	useFreshSubscriptions(snapshot, held.can.manage);
	return (
		<section aria-label={t("subscriptions")}>
			{snapshot.reports.length === 0 ? (
				<QuietNote>{t("noSources")}</QuietNote>
			) : (
				<div className={styles.limits}>
					{snapshot.reports.map((report) => (
						<Subscription key={report.id} manage={held.can.manage} report={report} tooltip={tooltip} />
					))}
				</div>
			)}
			<UsageTooltip handle={tooltip} />
		</section>
	);
}

/** One provider: its plan or credit, its links, what went wrong, and its limits. */
function Subscription({
	report,
	manage,
	tooltip,
}: {
	readonly report: UsageReport;
	readonly manage: UsageHeld["can"]["manage"];
	readonly tooltip: UsageTooltipHandle;
}) {
	const { t, locale } = useMessages(messages);
	const action = useAction(manage);
	const { id, title, manageUrl, plan, credit, windows, note, checkedAt } = report;
	const resets = useLimitResetsText(report);
	// All it can say is a sentence: there is nothing to read again.
	const isNoteAlone = note !== undefined && windows.length === 0 && credit === undefined && report.error === undefined;
	const error = report.error ?? action.error;
	const when = new Date(checkedAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
	return (
		<section aria-label={title} className={styles.provider} data-usage-report={id}>
			<header className={styles.head}>
				<h2 className={styles.name}>{title}</h2>
				{credit === undefined ? (
					<span className={styles.plan}>{plan}</span>
				) : (
					<span className={styles.credit}>{t("creditLeft", formatCredit(credit, locale))}</span>
				)}
				<BillingLabel billing={report.billing} tooltip={tooltip} />
				<RefreshButton
					at={checkedAt}
					label={t("refreshOne", title)}
					onRefresh={
						isNoteAlone
							? undefined
							: manage && (() => void action.run((ctx) => manage.refresh({ source: id }, ctx)))
					}
					pending={action.pending}
				/>
				{manageUrl === undefined ? null : <ManageLink href={manageUrl} label={t("manageOne", title)} />}
			</header>
			{error === undefined ? null : (
				<Notice.Root className={styles.wide} live={false} semantic="warning">
					<Notice.Icon />
					<Notice.Trigger>{checkedAt > 0 ? t("stale", when) : t("failed")}</Notice.Trigger>
					<Notice.Detail>
						<span className={styles.detail}>{error}</span>
					</Notice.Detail>
				</Notice.Root>
			)}
			{resets === undefined ? null : (
				<div className={styles.wide}>
					<QuietNote>{resets}</QuietNote>
				</div>
			)}
			{orderLimits(windows).map((window) => (
				<SubscriptionLimit key={window.id} tooltip={tooltip} window={window} />
			))}
			{windows.length === 0 && credit === undefined && report.error === undefined ? (
				<div className={styles.wide}>
					<QuietNote>{note ?? t(checkedAt > 0 ? "noLimits" : "loading")}</QuietNote>
				</div>
			) : null}
		</section>
	);
}

/**
 * The way to a provider's own page, an icon of Refresh's size: opens `href` in a new tab; `label` is its name and its
 * tooltip.
 */
function ManageLink({ href, label }: { readonly href: string; readonly label: string }) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<a
						aria-label={label}
						className={styles.manage}
						data-usage-manage=""
						href={href}
						rel="noopener noreferrer"
						target="_blank"
					/>
				}
			>
				<OpenInNewIcon />
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>
						<TooltipText lines={[]} title={label} />
					</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

/**
 * A row of the grid for one limit: its bar with a mark for the time passed, how much is used, and when it resets, the
 * details on hover or focus.
 */
function SubscriptionLimit({
	window,
	tooltip,
}: {
	readonly window: UsageWindow;
	readonly tooltip: UsageTooltipHandle;
}) {
	const { t, locale } = useMessages(messages);
	const now = useCurrentMinute();
	const { id, name, resetsAt } = window;
	const used = clampPercent(window.usedPercent);
	const percent = `${Math.round(used)}%`;
	const pace = limitPace(window, now);
	const alarm = limitAlarm(used, pace);
	const period = limitPeriodName(window.period, t);
	const title = `${name} ${period}`;
	const lines: FigureLine[] = [[t("used"), percent]];
	if (pace !== undefined) lines.push([t("elapsed"), `${Math.round(pace.elapsed)}%`]);
	if (resetsAt !== undefined) {
		const at = new Date(resetsAt).toLocaleString(locale, {
			weekday: "short",
			month: "short",
			day: "numeric",
			hour: "numeric",
			minute: "2-digit",
		});
		lines.push([t("resets"), at]);
	}
	return (
		<Tooltip.Trigger
			handle={tooltip}
			payload={{ title, lines }}
			render={
				<div
					className={styles.limit}
					data-usage-limit={id}
					// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The focus shows the row's tooltip to a keyboard
					tabIndex={0}
				/>
			}
		>
			<span className={styles.limitName}>
				{name} <span className={styles.period}>{period}</span>
			</span>
			<span className={styles.gauge}>
				<Meter.Root aria-label={title} semantic={alarm} value={used}>
					<Meter.Track className={styles.track}>
						<Meter.Indicator />
					</Meter.Track>
				</Meter.Root>
				{pace === undefined ? null : (
					<span aria-hidden className={styles.elapsed} style={{ insetInlineStart: `${pace.elapsed}%` }} />
				)}
			</span>
			<span className={styles.percent} data-alarm={alarm}>
				{percent}
			</span>
			<span className={styles.reset}>
				{resetsAt === undefined
					? null
					: resetsAt <= now
						? t("resetDue")
						: t("resetsIn", formatDuration(resetsAt - now))}
			</span>
		</Tooltip.Trigger>
	);
}
