// The Usage thing's part of its Settings face: which limit the circle in the sidebar shows, and the model preferences.

import {
	ErrorLine,
	PickRow,
	RowList,
	type ThingSettingsProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { UsageOverviewKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { ModelPreferencesSettings } from "./model-preferences-settings.tsx";
import { sidebarLimitKey, sidebarLimitOptions } from "./sidebar-limit.ts";
import { useCurrentMinute } from "./use-current-minute.ts";

/** What the part reads: its registration's `read` (`web.tsx`). */
export const SETTINGS_READ = ["snapshot", "sidebarLimit", "modelPreferences"] as const;

/** The thing as the part holds it. */
export type UsageSettingsHeld = ThingSettingsProps<typeof UsageOverviewKind, typeof SETTINGS_READ>["held"];

/** A list to pick the limit from, its name alone where the face is read-only or the reader may not change it. */
export function UsageSettings({ held, readOnly }: ThingSettingsProps<typeof UsageOverviewKind, typeof SETTINGS_READ>) {
	const { t, locale } = useMessages(messages);
	const now = useCurrentMinute();
	const { snapshot, sidebarLimit } = held.data;
	const manage = readOnly ? undefined : held.can.manage;
	const action = useAction(held);
	const options = sidebarLimitOptions(snapshot.reports, sidebarLimit, { t, locale, now });
	const pick = (value: string) => {
		const limit = options.find((option) => option.value === value)?.limit;
		if (manage !== undefined && limit !== undefined) void action.run((ctx) => manage.setSidebarLimit({ limit }, ctx));
	};
	return (
		<>
			<RowList>
				<PickRow
					data={{ "data-usage-sidebar-limit": "" }}
					description={t("sidebarLimitHelp")}
					label={t("sidebarLimit")}
					onPick={manage && pick}
					options={options}
					pending={action.pending}
					presentation="dropdown"
					value={sidebarLimitKey(sidebarLimit)}
				/>
			</RowList>
			<ErrorLine text={action.error} />
			<ModelPreferencesSettings held={held} readOnly={readOnly} />
		</>
	);
}
