// A line of the breakdown table, and a line under one that is open: a name, its count, its share and its cost, with the
// rest on hover or focus.

import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { ChevronRightIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import type { BreakdownLine, BreakdownPart, UsageMetric } from "./breakdown-lines.ts";
import styles from "./breakdown-row.module.css";
import { ColorSwatch } from "./color-swatch.tsx";
import type { StatRow } from "./contract.ts";
import { messages } from "./messages.ts";
import { usageCost } from "./usage-cost.ts";
import { formatCount, formatShare } from "./usage-format.ts";
import type { UsageTip, UsageTooltipHandle } from "./usage-tooltip.tsx";

/** What every line counts by, the whole its share is of, and the table's tooltip. */
type RowFigures = {
	readonly metric: UsageMetric;
	readonly whole: number;
	readonly tooltip: UsageTooltipHandle;
};

/** `line`; where it has parts the whole line opens them, its button being the keyboard's way. */
export function BreakdownRow({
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
export function BreakdownPartRow({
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
