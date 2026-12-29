// The Antigravity provider's status line and Settings: CLI login, models and refresh.

import { Stack, Text } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	RowList,
	type ThingSettingsProps,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { ModelsRefreshedRow, ModelsRow } from "@earendil-works/pi-roam/v1/web/providers";
import styles from "./antigravity-provider-settings.module.css";
import type { AntigravityProviderKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** What the provider's status line reads. */
export const ANTIGRAVITY_STATUS_READ = ["info", "cliStatus"] as const;

/** What the provider's Settings part reads. */
export const ANTIGRAVITY_SETTINGS_READ = ["info", "cliStatus", "models", "modelsRefreshedAt"] as const;

/** The provider's status under its name: whether its CLI is signed in. */
export function AntigravityProviderStatus({
	held,
}: ThingSettingsProps<typeof AntigravityProviderKind, typeof ANTIGRAVITY_STATUS_READ>) {
	const { t } = useMessages(messages);
	const { info, cliStatus } = held.data;
	const signedIn = info.status === "signedIn";
	return (
		<Text data-antigravity-provider-status={info.status}>
			{cliStatus.checking ? null : <span className={styles.dot} data-ok={signedIn ? "" : undefined} />}
			{t(cliStatus.checking ? "checking" : signedIn ? "signedIn" : "signedOut")}
		</Text>
	);
}

/** The provider's Settings part: its models, then the CLI, its account and what to do when it isn't ready. */
export function AntigravityProviderSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof AntigravityProviderKind, typeof ANTIGRAVITY_SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { info, cliStatus, models, modelsRefreshedAt } = held.data;
	const { checking, available, loggedIn, version, path, account, plan, detail } = cliStatus;
	const refresh = readOnly ? undefined : held.can.manage?.refreshModels;
	const refreshing = useAction(held.can.manage);
	const cli = checking ? t("checking") : !available ? t("notInstalled") : version ? `v${version}` : t("installed");
	const todo = available ? t("loginInstructions") : t("installInstructions");
	return (
		<Stack align="stretch" gap="small">
			<RowList data={{ "data-antigravity-provider-settings": "" }}>
				<ModelsRow models={models.rows} providerName={info.providerName} />
				<ModelsRefreshedRow
					refresh={
						refresh === undefined
							? undefined
							: {
									run: () => void refreshing.run((ctx) => refresh({}, ctx)),
									pending: refreshing.pending,
								}
					}
					refreshedAt={modelsRefreshedAt}
				/>
			</RowList>
			<RowList data={{ "data-antigravity-provider-cli": "" }}>
				<ValueRow label={t("cli")} value={cli} />
				{path ? <ValueRow label={t("path")} value={path} /> : null}
				{available ? (
					<ValueRow label={t("account")} value={loggedIn ? (account ?? t("loggedIn")) : t("loggedOut")} />
				) : null}
				{plan ? <ValueRow label={t("plan")} value={plan} /> : null}
			</RowList>
			{detail ? <Text data-antigravity-provider-detail>{detail}</Text> : null}
			{!checking && !loggedIn ? <Text>{todo}</Text> : null}
			<ErrorLine text={refreshing.error} />
		</Stack>
	);
}
