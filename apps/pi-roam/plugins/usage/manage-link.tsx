// The way to a provider's own page: an icon after Refresh, and of its size.

import { Tooltip } from "@earendil-works/elanor-react";
import { OpenInNewIcon } from "@earendil-works/pi-roam/v1/web";
import styles from "./manage-link.module.css";
import { TooltipText } from "./usage-tooltip.tsx";

/** Opens `href` in a new tab; `label` is its name and its tooltip. */
export function ManageLink({ href, label }: { readonly href: string; readonly label: string }) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<a
						aria-label={label}
						className={styles.manage}
						data-usage-manage=""
						href={href}
						rel="noopener noreferrer"
						target="_blank"
					/>
				}
			>
				<OpenInNewIcon />
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>
						<TooltipText lines={[]} title={label} />
					</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}
