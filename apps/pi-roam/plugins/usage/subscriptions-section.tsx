// Subscriptions: one table over all providers, so names, bars, percentages, resets and refresh buttons line up. A narrow
// place puts each limit on two lines: its name and bar, then how much is used and when it resets.

import { Link, Meter, Notice, Tooltip } from "@earendil-works/elanor-react";
import { OpenInNewIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { UsageReport, UsageSnapshot, UsageWindow } from "./contract.ts";
import { alarmOf, clamp, duration, money, orderWindows, paceOf } from "./format.ts";
import { messages } from "./messages.ts";
import { Quiet, RefreshButton, type Tip, TipView, useMinute, useTip } from "./parts.tsx";
import styles from "./stats.module.css";
import type { HeldStats } from "./stats-page.tsx";
import { FRESH_MS, useFresh } from "./use-fresh.ts";

type TipHandle = ReturnType<typeof useTip>;

export function SubscriptionsSection({ held }: { readonly held: HeldStats }) {
	const { t } = useMessages(messages);
	const tip = useTip();
	const { reports } = held.data.snapshot;
	useFreshSubscriptions(held.data.snapshot, held.can.manage);
	return (
		<section aria-label={t("subscriptions")} className={styles.section}>
			{reports.length === 0 ? (
				<Quiet>{t("noSources")}</Quiet>
			) : (
				<div className={styles.limits}>
					{reports.map((report) => (
						<Provider held={held} key={report.id} report={report} tip={tip} />
					))}
				</div>
			)}
			<TipView handle={tip} />
		</section>
	);
}

/** Keeps the subscriptions fresh while the caller shows, for a reader who may refresh them (`manage`). */
export function useFreshSubscriptions({ reports }: UsageSnapshot, manage: HeldStats["can"]["manage"]): void {
	const action = useAction(manage);
	const oldest = Math.min(...reports.map(({ checkedAt }) => checkedAt));
	useFresh(
		reports.length === 0 ? Number.POSITIVE_INFINITY : oldest,
		manage && (() => action.run((ctx) => manage.refresh({ maxAge: FRESH_MS }, ctx))),
	);
}

function Provider({
	report,
	held,
	tip,
}: {
	readonly report: UsageReport;
	readonly held: HeldStats;
	readonly tip: TipHandle;
}) {
	const { t, locale } = useMessages(messages);
	const action = useAction(held);
	const manage = held.can.manage;
	const { id, title, manageUrl, plan, credit, windows, error, checkedAt } = report;
	const when = new Date(checkedAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
	return (
		<section aria-label={title} className={styles.provider} data-provider-stats-report={id}>
			<header className={styles.head}>
				<h2 className={styles.name}>{title}</h2>
				<span className={styles.plan}>
					{credit === undefined ? (
						plan
					) : (
						<span className={styles.balance}>{t("creditLeft", money(credit, locale))}</span>
					)}
				</span>
				{manageUrl === undefined ? null : (
					<Link
						aria-label={t("manageOne", title)}
						className={styles.manage}
						href={manageUrl}
						rel="noopener noreferrer"
						target="_blank"
						variant="inherit"
					>
						{t("manage")} <OpenInNewIcon size={16} />
					</Link>
				)}
				<RefreshButton
					at={checkedAt}
					label={t("refreshOne", title)}
					onRefresh={manage && (() => void action.run((ctx) => manage.refresh({ source: id }, ctx)))}
					pending={action.pending}
				/>
			</header>
			{error === undefined && action.error === undefined ? null : (
				<Notice.Root className={styles.wide} live={false} semantic="warning">
					<Notice.Icon />
					<Notice.Trigger>{checkedAt > 0 ? t("stale", when) : t("failed")}</Notice.Trigger>
					<Notice.Detail>
						<span className={styles.detail}>{error ?? action.error}</span>
					</Notice.Detail>
				</Notice.Root>
			)}
			{orderWindows(windows).map((window) => (
				<Limit key={window.id} tip={tip} window={window} />
			))}
			{windows.length === 0 && credit === undefined && error === undefined ? (
				<p className={`${styles.wide} ${styles.note}`}>{t(checkedAt > 0 ? "noLimits" : "loading")}</p>
			) : null}
		</section>
	);
}

function Limit({ window, tip }: { readonly window: UsageWindow; readonly tip: TipHandle }) {
	const { t, locale } = useMessages(messages);
	const now = useMinute();
	const used = clamp(window.usedPercent);
	const percent = String(Math.round(used));
	const pace = paceOf(window, now);
	const alarm = alarmOf(used, pace);
	const period = usePeriod(window.period);
	const { resetsAt } = window;
	const left = resetsAt === undefined ? undefined : resetsAt - now;
	const title = `${window.name} ${period}`;
	const lines: Tip["lines"][number][] = [[t("used"), `${percent}%`]];
	if (pace !== undefined) lines.push([t("elapsed"), `${Math.round(pace.elapsed)}%`]);
	if (resetsAt !== undefined)
		lines.push([
			t("resets"),
			new Date(resetsAt).toLocaleString(locale, {
				weekday: "short",
				month: "short",
				day: "numeric",
				hour: "numeric",
				minute: "2-digit",
			}),
		]);
	return (
		<Tooltip.Trigger
			handle={tip}
			payload={{ title, lines }}
			render={
				// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The focus shows the row's tooltip to a keyboard
				<div className={styles.limit} data-provider-stats-limit={window.id} tabIndex={0} />
			}
		>
			<span className={styles.limitName}>
				{window.name} <span className={styles.faded}>{period}</span>
			</span>
			<span className={styles.gauge}>
				<Meter.Root aria-label={title} semantic={alarm} value={used}>
					<Meter.Track>
						<Meter.Indicator />
					</Meter.Track>
				</Meter.Root>
				{pace === undefined ? null : (
					<span aria-hidden className={styles.mark} style={{ insetInlineStart: `${pace.elapsed}%` }} />
				)}
			</span>
			<span className={styles.percent} data-alarm={alarm}>
				{percent}%
			</span>
			<span className={styles.reset}>
				{left === undefined ? null : left <= 0 ? t("resetDue") : t("resetsIn", duration(left))}
			</span>
		</Tooltip.Trigger>
	);
}

/** "5h", "week": a window's length in words. */
function usePeriod(period: string): string {
	const { t } = useMessages(messages);
	return period === "7d" ? t("week") : period;
}
