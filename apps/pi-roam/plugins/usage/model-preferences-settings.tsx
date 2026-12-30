// The model preferences in Usage's Settings: off until someone turns them on, then the list of what agents should use.

import { ErrorLine, RowHeading, RowList, SwitchRow, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ModelPreferences, UsageSnapshot } from "./contract.ts";
import { messages } from "./messages.ts";
import type { EditPreferences } from "./model-preferences.ts";
import styles from "./model-preferences-settings.module.css";
import { PreferencesInfo } from "./preferences-info.tsx";
import { PreferenceList } from "./preference-list.tsx";
import { useFreshSubscriptions } from "./use-fresh-figures.ts";
import type { UsageSettingsHeld } from "./usage-settings.tsx";

/** The switch and, while it is on, the list; both only shown where the reader may not change them. */
export function ModelPreferencesSettings({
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
