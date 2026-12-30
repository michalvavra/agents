// The button that reads figures again: a subscription's, or the sessions'.

import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { RefreshIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { messages } from "./messages.ts";
import styles from "./refresh-button.module.css";
import { TooltipText } from "./usage-tooltip.tsx";

/** Reads something again, saying on hover when it was last read; nothing for a reader who may not (no `onRefresh`). */
export function RefreshButton({
	label,
	at,
	pending,
	onRefresh,
}: {
	readonly label: string;
	readonly at: EpochMs;
	readonly pending: boolean;
	readonly onRefresh: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	if (onRefresh === undefined) return null;
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						aria-busy={pending}
						aria-label={label}
						data-usage-refresh=""
						className={pending ? styles.turning : undefined}
						onClick={() => {
							// Not `disabled` meanwhile: that would drop the focus and the tooltip.
							if (!pending) onRefresh();
						}}
					/>
				}
			>
				<RefreshIcon />
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>
						<TooltipText lines={at > 0 ? [[t("updated"), <TimeAgo at={at} key="at" />]] : []} title={label} />
					</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}
