// Usage over any page: a dialog on a desktop, a full sheet on a phone; Back closes it.

import { SheetFrame, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ModalRouteProps } from "@earendil-works/pi-roam/v1/web/kit";
import type { UsageSection } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { UsagePageView } from "./usage-page.tsx";
import styles from "./usage-sheet.module.css";

/** The page in a sheet, at its piece of the address. */
export function UsageSheetView({ route, close }: ModalRouteProps<UsageSection>) {
	const { t } = useMessages(messages);
	return (
		<SheetFrame onClose={close} title={t("title")}>
			<div className={styles.content}>
				<UsagePageView route={route} />
			</div>
		</SheetFrame>
	);
}
