// How a subscription is paid for, as a small label of one size; its tooltip has the full words.

import { Tooltip } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useId } from "react";
import styles from "./billing-label.module.css";
import type { BillingKind } from "./contract.ts";
import { messages } from "./messages.ts";
import type { UsageTooltipHandle } from "./usage-tooltip.tsx";

/** "SUB", or "API" for what is paid for by use. Hover, focus and a tap say it in full, as a screen reader does. */
export function BillingLabel({
	billing,
	tooltip,
}: {
	readonly billing: BillingKind;
	readonly tooltip: UsageTooltipHandle;
}) {
	const { t } = useMessages(messages);
	const id = useId();
	const isPaid = billing === "usage";
	const title = t(isPaid ? "payPerUse" : "flatPlan");
	return (
		<Tooltip.Trigger
			closeOnClick={false}
			handle={tooltip}
			id={id}
			payload={{ title, lines: [] }}
			render={
				<span
					className={styles.billing}
					data-billing={billing}
					// A finger has no hover, and its tap opens no tooltip by itself.
					onPointerUp={({ pointerType }) => {
						if (pointerType !== "mouse") tooltip.open(id);
					}}
					// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The focus shows the tooltip to a keyboard
					tabIndex={0}
				/>
			}
		>
			<span aria-hidden>{t(isPaid ? "payPerUseShort" : "flatPlanShort")}</span>
			<span className={styles.spoken}>{title}</span>
		</Tooltip.Trigger>
	);
}
