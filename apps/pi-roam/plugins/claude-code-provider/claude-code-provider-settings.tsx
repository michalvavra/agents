// The Claude Code provider's status line and Settings: CLI login, models, refresh, and prompt cache.

import { Stack, Text } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	RowList,
	type ThingSettingsProps,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { ModelsRefreshedRow, ModelsRow, PromptCacheSettings } from "@earendil-works/pi-roam/v1/web/providers";
import styles from "./claude-code-provider-settings.module.css";
import type { ClaudeCodeProviderKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** What the provider's status line reads. */
export const CLAUDE_CODE_STATUS_READ = ["info", "cliStatus"] as const;

/** What the provider's Settings part reads. */
export const CLAUDE_CODE_SETTINGS_READ = ["info", "cliStatus", "models", "modelsRefreshedAt", "promptCache"] as const;

/** The provider's CLI/login status under its name. */
export function ClaudeCodeProviderStatus({
	held,
}: ThingSettingsProps<typeof ClaudeCodeProviderKind, typeof CLAUDE_CODE_STATUS_READ>) {
	const { t } = useMessages(messages);
	const { info, cliStatus } = held.data;
	const signedIn = info.status === "signedIn";
	return (
		<Text data-claude-code-provider-status={info.status}>
			{cliStatus.checking ? null : <span className={styles.dot} data-ok={signedIn ? "" : undefined} />}
			{t(cliStatus.checking ? "checking" : signedIn ? "signedIn" : "signedOut")}
		</Text>
	);
}

/** The provider's Settings part. */
export function ClaudeCodeProviderSettings({
	thing,
	held,
	readOnly,
}: ThingSettingsProps<typeof ClaudeCodeProviderKind, typeof CLAUDE_CODE_SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { info, cliStatus, models, modelsRefreshedAt, promptCache } = held.data;
	const refresh = readOnly ? undefined : held.can.manage?.refreshModels;
	const refreshing = useAction(held.can.manage);
	const { checking, available, loggedIn, version, path, account, plan, detail } = cliStatus;
	const cli = checking ? t("checking") : !available ? t("notInstalled") : version ? `v${version}` : t("installed");
	return (
		<Stack align="stretch" gap="small">
			<RowList data={{ "data-claude-code-provider-settings": "" }}>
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
			<RowList data={{ "data-claude-code-provider-cli": "" }}>
				<ValueRow label={t("cli")} value={cli} />
				{path ? <ValueRow label={t("path")} value={path} /> : null}
				{available ? (
					<ValueRow label={t("account")} value={loggedIn ? (account ?? t("loggedIn")) : t("loggedOut")} />
				) : null}
				{plan ? <ValueRow label={t("plan")} value={plan} /> : null}
			</RowList>
			{detail ? <Text data-claude-code-provider-detail>{detail}</Text> : null}
			{!checking && !loggedIn ? <Text>{t("loginInstructions")}</Text> : null}
			<ErrorLine text={refreshing.error} />
			<PromptCacheSettings
				promptCache={promptCache}
				provider={thing}
				set={readOnly ? undefined : held.can.manage?.setPromptCache}
			/>
		</Stack>
	);
}
