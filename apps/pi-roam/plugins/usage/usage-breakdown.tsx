// A range broken down: a table by provider, model, folder, weekday or time of day. A provider opens to its models, and
// a model used through several providers to those. A line is a name, its count, its share and its cost, with the rest on
// hover or focus.

import { IconButton, Table, Tooltip } from "@earendil-works/elanor-react";
import { ChevronRightIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { Fragment, type ReactNode, useState } from "react";
import {
	type BreakdownLine,
	breakdownLines,
	type BreakdownPart,
	USAGE_BREAKDOWNS,
	type UsageBreakdown,
	type UsageMetric,
} from "./breakdown-lines.ts";
import { ChoiceSwitch } from "./choice-switch.tsx";
import { ColorSwatch } from "./color-swatch.tsx";
import type { StatRange, StatRow } from "./contract.ts";
import { messages } from "./messages.ts";
import type { ProviderLooks } from "./provider-colors.ts";
import { QuietNote } from "./quiet-note.tsx";
import styles from "./usage-breakdown.module.css";
import { formatCount, formatShare, usageCost } from "./usage-format.ts";
import type { UsageTip, UsageTooltipHandle } from "./usage-tooltip.tsx";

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

/** What every line counts by, the whole its share is of, and the table's tooltip. */
type RowFigures = {
	readonly metric: UsageMetric;
	readonly whole: number;
	readonly tooltip: UsageTooltipHandle;
};

/** `line`; where it has parts the whole line opens them, its button being the keyboard's way. */
function BreakdownRow({
	line: { row, name, color, aside, parts },
	isFoldable,
	isOpen,
	onToggle,
	...figures
}: RowFigures & {
	readonly line: BreakdownLine;
	/** Whether other lines of the table may open: this one then keeps the room of their button. */
	readonly isFoldable: boolean;
	readonly isOpen: boolean;
	readonly onToggle: () => void;
}) {
	const tip = useRowTip(row, name);
	const opens = parts.length > 0;
	return (
		<Tooltip.Trigger
			handle={figures.tooltip}
			payload={tip}
			render={
				<tr
					className={styles.row}
					data-opens={opens ? "" : undefined}
					onClick={opens ? onToggle : undefined}
					tabIndex={opens ? undefined : 0}
				/>
			}
		>
			<RowCells {...figures} row={row}>
				{opens ? (
					<IconButton
						aria-expanded={isOpen}
						aria-label={name}
						className={styles.fold}
						onClick={(event) => {
							// The line's own click would close it again.
							event.stopPropagation();
							onToggle();
						}}
					>
						<ChevronRightIcon />
					</IconButton>
				) : isFoldable ? (
					<span className={styles.fold} />
				) : null}
				{color === undefined ? null : <ColorSwatch color={color} />}
				<span className={styles.text}>
					<span>{name}</span>
					{aside === undefined ? null : <span className={styles.aside}>{aside}</span>}
				</span>
			</RowCells>
		</Tooltip.Trigger>
	);
}

/** `part` under the open line named `of`. */
function BreakdownPartRow({
	part: { row, name },
	of,
	...figures
}: RowFigures & { readonly part: BreakdownPart; readonly of: string }) {
	const tip = useRowTip(row, `${of}, ${name}`);
	return (
		<Tooltip.Trigger
			handle={figures.tooltip}
			payload={tip}
			render={<tr className={styles.row} data-part="" tabIndex={0} />}
		>
			<RowCells {...figures} row={row}>
				{name}
			</RowCells>
		</Tooltip.Trigger>
	);
}

/** Everything counted of `row`, titled `title`. */
function useRowTip(row: StatRow, title: string): UsageTip {
	const { t, locale } = useMessages(messages);
	const { sessions, answers, tokens, cached } = row;
	const { lines, note } = usageCost(row, t, locale);
	return {
		title,
		lines: [
			[t("sessions"), formatCount(sessions, locale)],
			[t("answers"), formatCount(answers, locale)],
			[t("tokens"), formatCount(tokens, locale)],
			[t("cached"), formatShare(cached, tokens)],
			...lines,
		],
		note,
	};
}

/** The four cells of a line, its name as `children`. */
function RowCells({
	row,
	metric,
	whole,
	children,
}: Pick<RowFigures, "metric" | "whole"> & { readonly row: StatRow; readonly children: ReactNode }) {
	const { t, locale } = useMessages(messages);
	return (
		<>
			<th scope="row">
				<span className={styles.name}>{children}</span>
			</th>
			<td>{formatCount(row[metric], locale)}</td>
			<td>{formatShare(row[metric], whole)}</td>
			<td>{usageCost(row, t, locale).text}</td>
		</>
	);
}
