// The Sessions tab: what Pi Roam's sessions used in the last 7, 30 or 90 days, read from their files once this shows. What
// couldn't be read stands beside the figures that could. The figures of a time range are its totals, the calendar and the
// breakdown, which share what is counted, the providers' looks and one tooltip.

import { Notice } from "@earendil-works/elanor-react";
import { useAction, useMessages, useWatch } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { USAGE_METRICS, type UsageMetric } from "./breakdown-lines.ts";
import { ChoiceSwitch } from "./choice-switch.tsx";
import { FRESH_FIGURES_MS, type SessionStats, type StatProblem, type UsageReport } from "./contract.ts";
import { messages, type UsageTexts } from "./messages.ts";
import { providerLooks } from "./provider-colors.ts";
import { QuietNote } from "./quiet-note.tsx";
import { RefreshButton } from "./refresh-button.tsx";
import { STAT_RANGE_DAYS } from "./session-stats.ts";
import styles from "./sessions-section.module.css";
import { UsageBreakdownTable } from "./usage-breakdown.tsx";
import { UsageCalendarGrid } from "./usage-calendar-grid.tsx";
import type { UsageHeld } from "./usage-hold.ts";
import { UsageTooltip, useUsageTooltip } from "./usage-tooltip.tsx";
import { UsageTotals } from "./usage-totals.tsx";
import { useFreshFigures } from "./use-fresh-figures.ts";

/** The sessions' figures for a reader who may see them (`stats`); `reports` names their providers. */
export function SessionsSection({
	stats,
	reports,
}: {
	readonly stats: NonNullable<UsageHeld["can"]["stats"]>;
	readonly reports: readonly UsageReport[];
}) {
	const { t } = useMessages(messages);
	const action = useAction(stats);
	const read = useWatch(stats.sessions);
	const [days, setDays] = useState("30");
	// Its own action: a refresh nobody pressed turns no button and shows no failure of the connection.
	const quiet = useAction(stats);
	useFreshFigures(read === undefined ? Number.POSITIVE_INFINITY : read.checkedAt, () =>
		quiet.run((ctx) => stats.refreshSessions({ maxAge: FRESH_FIGURES_MS }, ctx)),
	);
	if (read === undefined || read.checkedAt === 0) return <QuietNote>{t("loading")}</QuietNote>;
	return (
		<section aria-label={t("sessions")} className={styles.section}>
			<div className={styles.bar}>
				<ChoiceSwitch
					label={t("range")}
					onChoose={setDays}
					options={STAT_RANGE_DAYS.map((range) => [String(range), t("lastDays", range)])}
					value={days}
				/>
				<RefreshButton
					at={read.checkedAt}
					label={t("refresh")}
					onRefresh={() => void action.run((ctx) => stats.refreshSessions({}, ctx))}
					pending={action.pending}
				/>
			</div>
			{read.problems.map((problem) => (
				<SessionProblem key={problem.what} problem={problem} />
			))}
			<SessionFigures days={Number(days)} reports={reports} stats={read} />
		</section>
	);
}

/** A notice of `problem`, with the technical reason one press away. */
export function SessionProblem({ problem }: { readonly problem: StatProblem }) {
	const { t } = useMessages(messages);
	const { what, detail } = problem;
	return (
		<Notice.Root data-usage-problem={what} live={false} semantic={what === "all" ? "negative" : "warning"}>
			<Notice.Icon />
			<Notice.Trigger>{problemTitle(problem, t)}</Notice.Trigger>
			<Notice.Detail>
				<span className={styles.detail}>{t("problemHelp")}</span>
				<code className={styles.detail}>{detail}</code>
			</Notice.Detail>
		</Notice.Root>
	);
}

function problemTitle({ what, count }: StatProblem, t: UsageTexts): string {
	switch (what) {
		case "all":
			return t("problemAll");
		case "some":
			return t("problemSome", count);
		case "folders":
			return t("problemFolders");
	}
}

/** `stats` over its last `days` days; nothing for a range it doesn't have. */
export function SessionFigures({
	stats,
	days,
	reports,
}: {
	readonly stats: SessionStats;
	readonly days: number;
	readonly reports: readonly UsageReport[];
}) {
	const { t } = useMessages(messages);
	const tooltip = useUsageTooltip();
	const [metric, setMetric] = useState<UsageMetric>("answers");
	const providers = useMemo(() => providerLooks(reports, stats.ranges), [reports, stats.ranges]);
	const range = stats.ranges.find((one) => one.days === days);
	if (range === undefined) return null;
	return (
		<>
			<UsageTotals tooltip={tooltip} total={range.total} />
			<ChoiceSwitch
				label={t("metric")}
				onChoose={setMetric}
				options={USAGE_METRICS.map((one) => [one, t(one)])}
				value={metric}
			/>
			<UsageCalendarGrid days={days} metric={metric} providers={providers} stats={stats} tooltip={tooltip} />
			<UsageBreakdownTable metric={metric} providers={providers} range={range} tooltip={tooltip} />
			<UsageTooltip handle={tooltip} />
		</>
	);
}
