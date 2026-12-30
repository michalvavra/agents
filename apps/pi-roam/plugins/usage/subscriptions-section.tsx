// Subscriptions: one grid over all providers, so names, bars, percentages, resets and refresh buttons line up.

import { Notice } from "@earendil-works/elanor-react";
import { useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { BillingLabel } from "./billing-label.tsx";
import type { UsageReport } from "./contract.ts";
import { ManageLink } from "./manage-link.tsx";
import { messages } from "./messages.ts";
import { QuietNote } from "./quiet-note.tsx";
import { RefreshButton } from "./refresh-button.tsx";
import { SubscriptionLimit } from "./subscription-limit.tsx";
import styles from "./subscriptions-section.module.css";
import { useLimitResetsText } from "./use-limit-resets-text.ts";
import { useFreshSubscriptions } from "./use-fresh-figures.ts";
import { formatCredit, orderLimits } from "./usage-format.ts";
import type { UsageHeld } from "./usage-hold.ts";
import { UsageTooltip, type UsageTooltipHandle, useUsageTooltip } from "./usage-tooltip.tsx";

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
