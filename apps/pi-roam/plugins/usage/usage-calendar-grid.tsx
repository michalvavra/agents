// The last 90 days, a column a week, each day in its most used provider's colour, the stronger the more it used.

import { Tooltip } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, type KeyboardEvent, useMemo, useState } from "react";
import type { UsageMetric } from "./breakdown-lines.ts";
import { ColorSwatch } from "./color-swatch.tsx";
import type { SessionStats, StatDay } from "./contract.ts";
import { messages } from "./messages.ts";
import type { ProviderLooks } from "./provider-colors.ts";
import { type CalendarCell, calendarStep, usageCalendar } from "./usage-calendar.ts";
import styles from "./usage-calendar-grid.module.css";
import { usageCost } from "./usage-cost.ts";
import { formatCount } from "./usage-format.ts";
import type { UsageTip, UsageTooltipHandle } from "./usage-tooltip.tsx";

/** A Monday, a Wednesday and a Friday: every other row of the calendar is named. */
const NAMED_WEEKDAYS = ["2026-01-05", "2026-01-07", "2026-01-09"];

/** The calendar; days outside the last `days` are faint. One day takes the focus, and arrow keys move it. */
export function UsageCalendarGrid({
	stats,
	days,
	metric,
	providers,
	tooltip,
}: {
	readonly stats: SessionStats;
	readonly days: number;
	readonly metric: UsageMetric;
	readonly providers: ProviderLooks;
	readonly tooltip: UsageTooltipHandle;
}) {
	const { t, locale } = useMessages(messages);
	const { cells, months, weeks } = useMemo(() => usageCalendar(stats.today, stats.days), [stats.today, stats.days]);
	const [focused, setFocused] = useState(cells.length - 1);
	const highest = Math.max(1, ...stats.days.map((day) => day[metric]));
	// Noon, so the reader's own time zone keeps the day.
	const dated = (day: string, options: Intl.DateTimeFormatOptions) =>
		new Date(`${day}T12:00`).toLocaleDateString(locale, options);
	const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
		const next = calendarStep(event.key, focused, cells.length);
		if (next === undefined) return;
		// The arrow keys would scroll the page too.
		event.preventDefault();
		setFocused(next);
		event.currentTarget.querySelector<HTMLElement>(`[data-cell="${next}"]`)?.focus();
	};
	const tipOf = (day: string, used: StatDay | undefined): UsageTip => {
		const title = dated(day, { weekday: "short", month: "short", day: "numeric" });
		if (used === undefined) return { title, lines: [], note: t("nothing") };
		return {
			title,
			lines: [
				[t("provider"), providers.nameOf(used.provider)],
				[t("model"), used.model],
				[t("sessions"), formatCount(used.sessions, locale)],
				[t("answers"), formatCount(used.answers, locale)],
				[t("tokens"), formatCount(used.tokens, locale)],
				...usageCost(used, t, locale).lines,
			],
		};
	};
	const shownProviders = [...new Set(stats.days.map(({ provider }) => provider))];
	return (
		<div className={styles.block}>
			{/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- The arrow keys move between days. */}
			<div
				aria-label={t("calendar")}
				className={styles.calendar}
				onKeyDown={moveFocus}
				// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- A fieldset is a form's.
				role="group"
				// React's style type has no custom properties.
				style={{ "--weeks": weeks } as CSSProperties}
			>
				{months.map(({ week, day }) => (
					<span className={styles.month} key={day} style={{ gridColumn: week + 2 }}>
						{dated(day, { month: "short" })}
					</span>
				))}
				{NAMED_WEEKDAYS.map((day, index) => (
					<span className={styles.weekday} key={day} style={{ gridRow: index * 2 + 2 }}>
						{dated(day, { weekday: "short" })}
					</span>
				))}
				{cells.map((cell, index) => {
					const tip = tipOf(cell.day, cell.used);
					return (
						<Tooltip.Trigger
							aria-label={spokenTip(tip)}
							className={styles.day}
							data-cell={index}
							data-outside={cells.length - index > days ? "" : undefined}
							data-used={cell.used === undefined ? undefined : ""}
							handle={tooltip}
							key={cell.day}
							onFocus={() => setFocused(index)}
							payload={tip}
							style={cellStyle(cell, metric, highest, providers)}
							tabIndex={index === focused ? 0 : -1}
						/>
					);
				})}
			</div>
			{shownProviders.length < 2 ? null : (
				<div className={styles.keys}>
					{shownProviders.map((id) => (
						<span className={styles.key} key={id}>
							<ColorSwatch color={providers.colorOf(id)} />
							{providers.nameOf(id)}
						</span>
					))}
				</div>
			)}
		</div>
	);
}

/** A tooltip's text as one line: a day has no text of its own. */
function spokenTip({ title, lines, note }: UsageTip): string {
	return [title, ...lines.map((line) => line.join(" ")), ...(note === undefined ? [] : [note])].join(", ");
}

/** A day's place and, where it was used, its colour: logarithmic, or one busy day would leave the others blank. */
function cellStyle(
	{ week, weekday, used }: CalendarCell,
	metric: UsageMetric,
	highest: number,
	providers: ProviderLooks,
): CSSProperties {
	const place = { gridColumn: week + 2, gridRow: weekday + 2 };
	if (used === undefined) return place;
	const strength = 0.3 + (0.7 * Math.log1p(used[metric])) / Math.log1p(highest);
	const color = {
		"--day-color": providers.colorOf(used.provider),
		"--day-strength": `${Math.round(strength * 100)}%`,
	};
	return { ...place, ...color };
}
