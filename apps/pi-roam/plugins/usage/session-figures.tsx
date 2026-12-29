// The figures of one time range: totals, the calendar and the breakdown, which share what is counted, the providers'
// looks and one tooltip.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { USAGE_METRICS, type UsageMetric } from "./breakdown-lines.ts";
import { ChoiceSwitch } from "./choice-switch.tsx";
import type { SessionStats, UsageReport } from "./contract.ts";
import { messages } from "./messages.ts";
import { providerLooks } from "./provider-colors.ts";
import { UsageBreakdownTable } from "./usage-breakdown.tsx";
import { UsageCalendarGrid } from "./usage-calendar-grid.tsx";
import { UsageTooltip, useUsageTooltip } from "./usage-tooltip.tsx";
import { UsageTotals } from "./usage-totals.tsx";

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
