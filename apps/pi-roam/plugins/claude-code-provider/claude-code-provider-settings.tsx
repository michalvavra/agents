// The Claude Code provider on its Settings face: the status line under its name and the Settings part (models, the CLI
// and its login, what to do when it isn't ready, and the prompt cache settings).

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
import { cliStatusHint } from "./cli-status-hint.ts";
import type { ClaudeCodeCliStatus, ClaudeCodeProviderKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** What the status line reads. */
export const CLAUDE_CODE_STATUS_READ = ["info", "cliStatus"] as const;

/** What the Settings part reads. */
export const CLAUDE_CODE_SETTINGS_READ = ["info", "cliStatus", "models", "modelsRefreshedAt", "promptCache"] as const;

/** The message key of the status line. */
function statusLineKey({ checking, available, loggedIn, diagnostic }: ClaudeCodeCliStatus) {
	if (checking) return "checking";
	if (loggedIn) return "signedIn";
	if (!available) return "statusMissing";
	return diagnostic ? "statusUnreadable" : "signedOut";
}

/** The CLI's login under the provider's name. */
export function ClaudeCodeProviderStatus({
	held,
}: ThingSettingsProps<typeof ClaudeCodeProviderKind, typeof CLAUDE_CODE_STATUS_READ>) {
	const { t } = useMessages(messages);
	const { info, cliStatus } = held.data;
	return (
		<Text data-claude-code-provider-status={info.status}>
			{cliStatus.checking ? null : <span className={styles.dot} data-ok={cliStatus.loggedIn ? "" : undefined} />}
			{t(statusLineKey(cliStatus))}
		</Text>
	);
}

/** The rows about the CLI: its version, where it is, and whose login it holds. */
function ClaudeCliRows({ status }: { readonly status: ClaudeCodeCliStatus }) {
	const { t } = useMessages(messages);
	const { checking, available, loggedIn, diagnostic, version, path, account, plan } = status;
	const installed = version ? `v${version}` : t("installed");
	const login = loggedIn ? (account ?? t("loggedIn")) : t(diagnostic ? "loginUnknown" : "loggedOut");
	return (
		<RowList data={{ "data-claude-code-provider-cli": "" }}>
			<ValueRow label={t("cli")} value={checking ? t("checking") : available ? installed : t("notInstalled")} />
			{path ? <ValueRow label={t("path")} value={path} /> : null}
			{available ? <ValueRow label={t("account")} value={login} /> : null}
			{plan ? <ValueRow label={t("plan")} value={plan} /> : null}
		</RowList>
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
	const hint = cliStatusHint(cliStatus);
	return (
		<Stack align="stretch" gap="small">
			<RowList data={{ "data-claude-code-provider-settings": "" }}>
				<ModelsRow models={models.rows} providerName={info.providerName} />
				<ModelsRefreshedRow
					refresh={
						refresh === undefined
							? undefined
							: { run: () => void refreshing.run((ctx) => refresh({}, ctx)), pending: refreshing.pending }
					}
					refreshedAt={modelsRefreshedAt}
				/>
			</RowList>
			<ClaudeCliRows status={cliStatus} />
			{hint === undefined ? null : <Text data-claude-code-provider-hint={hint}>{t(hint)}</Text>}
			{/* With a hint, the detail only says the same for logs and agents. */}
			{hint === undefined && cliStatus.detail ? (
				<Text data-claude-code-provider-detail>{cliStatus.detail}</Text>
			) : null}
			<ErrorLine text={refreshing.error} />
			<PromptCacheSettings
				promptCache={promptCache}
				provider={thing}
				set={readOnly ? undefined : held.can.manage?.setPromptCache}
			/>
		</Stack>
	);
}
