// Pieces both sections use: one tooltip that everything in a section shares, a refresh button, the section's top line.

import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { RefreshIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { messages } from "./messages.ts";
import styles from "./stats.module.css";

/** A tooltip's text: a title over lines of a name and a value. */
export type Tip = {
	readonly title: string;
	readonly lines: readonly (readonly [name: string, value: string])[];
	readonly note?: string;
};

/** The handle of a section's one tooltip: its triggers take it with their `payload`, `TipView` draws it. */
export function useTip() {
	const [handle] = useState(() => Tooltip.createHandle<Tip>());
	return handle;
}

export function TipView({ handle }: { readonly handle: ReturnType<typeof useTip> }) {
	return (
		<Tooltip.Root handle={handle}>
			{({ payload }) => (
				<Tooltip.Portal>
					<Tooltip.Positioner>
						<Tooltip.Popup>{payload === undefined ? null : <TipText {...payload} />}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			)}
		</Tooltip.Root>
	);
}

function TipText({ title, lines, note }: Tip) {
	return (
		<span className={styles.tip}>
			<strong>{title}</strong>
			{lines.map(([name, value]) => (
				<span className={styles.tipLine} key={name}>
					<span>{name}</span>
					<span>{value}</span>
				</span>
			))}
			{note === undefined ? null : <span>{note}</span>}
		</span>
	);
}

/** An icon button that reads something again, saying on hover when it was read; nothing for a reader who may not. */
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
						className={pending ? styles.turning : undefined}
						onClick={() => {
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
						<span className={styles.tip}>
							<strong>{label}</strong>
							{at > 0 ? (
								<span className={styles.tipLine}>
									<span>{t("updated")}</span>
									<TimeAgo at={at} />
								</span>
							) : null}
						</span>
					</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

/** The time, a minute at a time: what is left of a limit counts down while the page stays open. */
export function useMinute(): number {
	return useSyncExternalStore(subscribe, minute, minute);
}

const MINUTE = 60_000;
const minute = () => Math.floor(Date.now() / MINUTE) * MINUTE;
function subscribe(changed: () => void): () => void {
	const timer = setInterval(changed, MINUTE / 4);
	return () => clearInterval(timer);
}

/** The children a section shows in place of figures: words alone. */
export function Quiet({ children }: { readonly children: ReactNode }) {
	return <p className={styles.note}>{children}</p>;
}
