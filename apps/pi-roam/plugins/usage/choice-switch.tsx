// One of a few choices, always one chosen: the time range, what is counted, how it is broken down.

import { ScrollArea, SegmentedControl } from "@earendil-works/elanor-react";
import styles from "./choice-switch.module.css";

/** A segmented control over `options`. Where it doesn't fit it scrolls inside itself, never the page. */
export function ChoiceSwitch<Value extends string>({
	label,
	value,
	options,
	onChoose,
}: {
	readonly label: string;
	readonly value: Value;
	readonly options: readonly (readonly [value: Value, label: string])[];
	readonly onChoose: (value: Value) => void;
}) {
	return (
		<ScrollArea.Root className={styles.scroll}>
			<ScrollArea.Viewport fade>
				<SegmentedControl.Root<Value>
					aria-label={label}
					className={styles.choice}
					density="compact"
					onValueChange={([next]) => {
						// Pressing the chosen one again clears it: it stays chosen here.
						if (next !== undefined) onChoose(next);
					}}
					value={[value]}
				>
					{options.map(([option, text]) => (
						<SegmentedControl.Item key={option} value={option}>
							{text}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
			</ScrollArea.Viewport>
			<ScrollArea.Scrollbar orientation="horizontal" visibility="scrolling">
				<ScrollArea.Thumb />
			</ScrollArea.Scrollbar>
		</ScrollArea.Root>
	);
}
