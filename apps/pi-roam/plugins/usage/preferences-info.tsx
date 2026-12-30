// What the model preferences are for, behind an icon: who knows it doesn't have to read it again.

import { IconButton } from "@earendil-works/elanor-react";
import { InfoIcon, Popover, useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import styles from "./preferences-info.module.css";

/** An icon button whose popover opens on a click, a tap, a key or a pointer that rests on it. */
export function PreferencesInfo() {
	const { t } = useMessages(messages);
	return (
		<Popover.Root>
			<Popover.Trigger openOnHover render={<IconButton aria-label={t("preferencesInfoLabel")} />}>
				<InfoIcon />
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" sideOffset={4}>
					<Popover.Popup className={styles.info}>{t("preferencesInfo")}</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
