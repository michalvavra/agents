// The Usage thing's part of its Settings face: which limit the circle in the sidebar shows, and the model preferences,
// off until someone turns them on, then the list of what agents should use. What these are for stands behind an icon:
// who knows it doesn't have to read it again.

import { IconButton } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	InfoIcon,
	PickRow,
	Popover,
	RowHeading,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { ModelPreferences, UsageOverviewKind, UsageSnapshot } from "./contract.ts";
import { messages } from "./messages.ts";
import type { EditPreferences } from "./model-preferences.ts";
import { PreferenceList } from "./preference-list.tsx";
import { sidebarLimitKey, sidebarLimitOptions } from "./sidebar-limit.ts";
import styles from "./usage-settings.module.css";
import { useCurrentMinute } from "./use-current-minute.ts";
import { useFreshSubscriptions } from "./use-fresh-figures.ts";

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

/** The switch and, while it is on, the list; both only shown where the reader may not change them. */
function ModelPreferencesSettings({
	held,
	readOnly,
}: {
	readonly held: UsageSettingsHeld;
	readonly readOnly: boolean;
}) {
	const { t } = useMessages(messages);
	const { snapshot, modelPreferences } = held.data;
	const action = useAction(held);
	const change = readOnly ? undefined : held.can.preferences;
	const edit: EditPreferences | undefined =
		change &&
		(async (edit) => {
			// Each change counts, also one made while another is on its way.
			const result = await action.overlap((ctx) => change.editModelPreferences({ edit }, ctx));
			return result.kind === "done";
		});
	return (
		<>
			<RowHeading>
				<span className={styles.heading}>
					{t("modelPreferences")} <PreferencesInfo />
				</span>
			</RowHeading>
			<RowList>
				<SwitchRow
					checked={modelPreferences.enabled}
					data={{ "data-usage-model-preferences": "" }}
					label={t("suggestModels")}
					onChange={edit && ((on) => void edit({ kind: "enable", on }))}
				/>
			</RowList>
			<ErrorLine text={action.error} />
			{modelPreferences.enabled ? (
				<PreferencesWithFigures edit={edit} held={held} preferences={modelPreferences} snapshot={snapshot} />
			) : null}
		</>
	);
}

/** The list, its figures read again while it shows. */
function PreferencesWithFigures({
	held,
	preferences,
	snapshot,
	edit,
}: {
	readonly held: UsageSettingsHeld;
	readonly preferences: ModelPreferences;
	readonly snapshot: UsageSnapshot;
	readonly edit: EditPreferences | undefined;
}) {
	useFreshSubscriptions(snapshot, held.can.manage);
	return <PreferenceList edit={edit} preferences={preferences} snapshot={snapshot} />;
}

/** An icon button whose popover opens on a click, a tap, a key or a pointer that rests on it. */
function PreferencesInfo() {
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
