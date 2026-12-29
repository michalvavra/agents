// A range's four totals, each with what its number alone doesn't say on hover or focus.

import { Tooltip } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { UsageMetric } from "./breakdown-lines.ts";
import type { UsedAmounts } from "./contract.ts";
import { messages } from "./messages.ts";
import { usageCost } from "./usage-cost.ts";
import { formatCount, formatDollars, formatShare } from "./usage-format.ts";
import type { UsageTip, UsageTooltipHandle } from "./usage-tooltip.tsx";
import styles from "./usage-totals.module.css";

/** One total: its key names it, `more` is its tooltip. */
type UsageTotal = {
	readonly key: UsageMetric | "paid";
	readonly figure: string;
	readonly more: Omit<UsageTip, "title">;
};

/** Sessions, answers, tokens and what was paid. */
export function UsageTotals({ total, tooltip }: { readonly total: UsedAmounts; readonly tooltip: UsageTooltipHandle }) {
	const { t, locale } = useMessages(messages);
	const { sessions, answers, tokens, cached, paid, covered } = total;
	const average = (part: number, whole: number) => formatCount(whole === 0 ? 0 : part / whole, locale);
	const { lines, note } = usageCost(total, t, locale);
	const totals: readonly UsageTotal[] = [
		{
			key: "sessions",
			figure: formatCount(sessions, locale),
			more: { lines: [[t("answersPerSession"), average(answers, sessions)]] },
		},
		{
			key: "answers",
			figure: formatCount(answers, locale),
			more: { lines: [[t("tokensPerAnswer"), average(tokens, answers)]] },
		},
		{
			key: "tokens",
			figure: formatCount(tokens, locale),
			more: { lines: [[t("cached"), formatShare(cached, tokens)]] },
		},
		{ key: "paid", figure: formatDollars(paid, locale), more: { lines, note } },
	];
	return (
		<div className={styles.totals}>
			{totals.map(({ key, figure, more }) => (
				<Tooltip.Trigger
					handle={tooltip}
					key={key}
					payload={{ title: `${t(key)}: ${figure}`, ...more }}
					render={
						// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The focus shows the tooltip to a keyboard
						<div className={styles.total} tabIndex={0} />
					}
				>
					<span className={styles.name}>{t(key)}</span>
					<strong className={styles.figure}>{figure}</strong>
					{key === "paid" && covered > 0 ? (
						<span className={styles.onApi}>{t("onApi", formatDollars(paid + covered, locale))}</span>
					) : null}
				</Tooltip.Trigger>
			))}
		</div>
	);
}
