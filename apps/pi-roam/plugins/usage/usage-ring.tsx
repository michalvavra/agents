// A limit as a small ring: the arc is how much is used, clockwise from the top, the number in it the percentage.

import type { LimitAlarm } from "./usage-format.ts";
import styles from "./usage-ring.module.css";

/** The ring's box, its stroke and its radius, in the drawing's own units; the size on the page is CSS's. */
const BOX = 28;
const STROKE = 2.5;
const RADIUS = (BOX - STROKE) / 2;
/** What a round cap adds at each end of the arc, in percent of the circle. */
const CAP = (STROKE / 2 / (2 * Math.PI * RADIUS)) * 100;

/** The ring of `percent` (0 to 100, whole), named `label` as a picture is: the number in it is never read out too. */
export function UsageRing({
	percent,
	alarm,
	label,
}: {
	readonly percent: number;
	readonly alarm: LimitAlarm;
	readonly label: string;
}) {
	const circle = { cx: BOX / 2, cy: BOX / 2, r: RADIUS, pathLength: 100 };
	// The caps count as used, or 97% would close the ring as 100% does.
	const start = Math.min(CAP, percent / 2);
	const length = percent - 2 * start;
	return (
		<svg aria-label={label} className={styles.ring} data-alarm={alarm} role="img" viewBox={`0 0 ${BOX} ${BOX}`}>
			<circle {...circle} className={styles.track} strokeWidth={STROKE} />
			{percent === 0 ? null : (
				<circle
					{...circle}
					className={styles.arc}
					strokeDasharray={percent === 100 ? undefined : `${length} 100`}
					strokeDashoffset={percent === 100 ? undefined : -start}
					strokeWidth={STROKE}
				/>
			)}
			<text aria-hidden className={styles.number} data-wide={percent === 100 ? "" : undefined} x="50%" y="50%">
				{percent}
			</text>
		</svg>
	);
}
