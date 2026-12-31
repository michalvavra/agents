// The tooltip of the page's figures. A section has one, which moves between its many triggers: they take its handle
// with their text as the payload.

import { Tooltip } from "@earendil-works/elanor-react";
import { type ReactNode, useState } from "react";
import type { FigureLine } from "./usage-format.ts";
import styles from "./usage-tooltip.module.css";

/** A tooltip's text: a title over lines of a name and a value, and a note below them. */
export type UsageTip = {
	readonly title: string;
	readonly lines: readonly FigureLine[];
	readonly note?: string | undefined;
};

/** The handle of a section's one tooltip: its triggers take it, `UsageTooltip` draws it. */
export function useUsageTooltip() {
	const [handle] = useState(() => Tooltip.createHandle<UsageTip>());
	return handle;
}

/** What `useUsageTooltip` gives: a component with triggers takes it from its section. */
export type UsageTooltipHandle = ReturnType<typeof useUsageTooltip>;

/** The one tooltip of `handle`'s triggers. */
export function UsageTooltip({ handle }: { readonly handle: UsageTooltipHandle }) {
	return (
		<Tooltip.Root handle={handle}>
			{({ payload }) => (
				<Tooltip.Portal>
					<Tooltip.Positioner>
						<Tooltip.Popup>{payload === undefined ? null : <TooltipText {...payload} />}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			)}
		</Tooltip.Root>
	);
}

/** A tooltip's text, for a tooltip of a control's own too: its values may be live. */
export function TooltipText({
	title,
	lines,
	note,
}: Omit<UsageTip, "lines"> & { readonly lines: readonly (readonly [name: string, value: ReactNode])[] }) {
	return (
		<span className={styles.text}>
			<strong>{title}</strong>
			{lines.map(([name, value]) => (
				<span className={styles.line} key={name}>
					<span>{name}</span>
					<span>{value}</span>
				</span>
			))}
			{note === undefined ? null : <span>{note}</span>}
		</span>
	);
}
