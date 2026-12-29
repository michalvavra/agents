// One limit of a subscription: its bar with a mark for the time passed, how much is used, and when it resets.

import { Meter, Tooltip } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { UsageWindow } from "./contract.ts";
import { limitPeriodName } from "./limit-names.ts";
import { messages } from "./messages.ts";
import styles from "./subscription-limit.module.css";
import { useCurrentMinute } from "./use-current-minute.ts";
import type { FigureLine } from "./usage-cost.ts";
import { clampPercent, formatDuration, limitAlarm, limitPace } from "./usage-format.ts";
import type { UsageTooltipHandle } from "./usage-tooltip.tsx";

/** A row of the subscriptions' grid, its details on hover or focus. */
export function SubscriptionLimit({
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
					data-full={used === 100 ? "" : undefined}
					data-usage-limit={id}
					// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The focus shows the row's tooltip to a keyboard
					tabIndex={0}
				/>
			}
		>
			<span className={styles.name}>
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
