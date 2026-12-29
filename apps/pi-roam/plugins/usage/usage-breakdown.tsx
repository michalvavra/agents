// A range broken down: a table by provider, model, folder, weekday or time of day. A provider opens to its models, and
// a model used through several providers to those.

import { Table } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { Fragment, useState } from "react";
import { BreakdownPartRow, BreakdownRow } from "./breakdown-row.tsx";
import { breakdownLines, USAGE_BREAKDOWNS, type UsageBreakdown, type UsageMetric } from "./breakdown-lines.ts";
import { ChoiceSwitch } from "./choice-switch.tsx";
import type { StatRange } from "./contract.ts";
import { messages } from "./messages.ts";
import type { ProviderLooks } from "./provider-colors.ts";
import { QuietNote } from "./quiet-note.tsx";
import styles from "./usage-breakdown.module.css";
import type { UsageTooltipHandle } from "./usage-tooltip.tsx";

const NONE_OPEN: ReadonlySet<string> = new Set();

/** The table of `range`, counted by `metric`. */
export function UsageBreakdownTable({
	range,
	metric,
	providers,
	tooltip,
}: {
	readonly range: StatRange;
	readonly metric: UsageMetric;
	readonly providers: ProviderLooks;
	readonly tooltip: UsageTooltipHandle;
}) {
	const { t, locale } = useMessages(messages);
	const [by, setBy] = useState<UsageBreakdown>("provider");
	const [open, setOpen] = useState(NONE_OPEN);
	const lines = breakdownLines(range, by, { metric, providers, t, locale });
	// Lines that don't open keep the room of the button, so the names line up.
	const isFoldable = by === "provider" || by === "model";
	const whole = range.total[metric];
	const toggle = (key: string) => {
		const next = new Set(open);
		if (!next.delete(key)) next.add(key);
		setOpen(next);
	};
	return (
		<div className={styles.breakdown}>
			<ChoiceSwitch
				label={t("breakdown")}
				onChoose={(next) => {
					setBy(next);
					// The keys are the new breakdown's: a model may be named as a provider is.
					setOpen(NONE_OPEN);
				}}
				options={USAGE_BREAKDOWNS.map((one) => [one, t(one)])}
				value={by}
			/>
			{lines.length === 0 ? (
				<QuietNote>{t("noSessions")}</QuietNote>
			) : (
				<Table.Container className={styles.scroll} fade>
					<table className={styles.table}>
						<thead>
							<tr>
								<th scope="col">{t(by)}</th>
								<th scope="col">{t(metric)}</th>
								<th scope="col">{t("share")}</th>
								<th scope="col">{t("cost")}</th>
							</tr>
						</thead>
						<tbody>
							{lines.map((line) => {
								const { key } = line.row;
								const isOpen = open.has(key);
								return (
									<Fragment key={key}>
										<BreakdownRow
											isFoldable={isFoldable}
											isOpen={isOpen}
											line={line}
											metric={metric}
											onToggle={() => toggle(key)}
											tooltip={tooltip}
											whole={whole}
										/>
										{isOpen
											? line.parts.map((part) => (
													<BreakdownPartRow
														key={part.row.key}
														metric={metric}
														of={line.name}
														part={part}
														tooltip={tooltip}
														whole={whole}
													/>
												))
											: null}
									</Fragment>
								);
							})}
						</tbody>
					</table>
				</Table.Container>
			)}
			{range.total.covered > 0 ? <QuietNote>{t("coveredNote")}</QuietNote> : null}
		</div>
	);
}
