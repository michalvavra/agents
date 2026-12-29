// The connection's Settings part: its accounts, each a row with its own sign-in. While a person signs in at Microsoft,
// in another tab, the list is read again until it is done.

import { Text } from "@earendil-works/elanor-react";
import { ErrorLine, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useState } from "react";
import { AccountRow } from "./account-row.tsx";
import styles from "./connection-settings.module.css";
import type { Accounts, Microsoft365Kind } from "./contract.ts";
import { messages } from "./messages.ts";

const READ_AGAIN_MS = 2_000;

/** The sign-in a person was given the page of: the connection has one waiting at a time. */
type OpenedSignIn = { readonly email: string; readonly url: string };

/** The accounts of a connection, and Sign in and Sign out for those who may manage it. */
export function ConnectionSettings({ held, readOnly }: ThingSettingsProps<typeof Microsoft365Kind>) {
	const { t } = useMessages(messages);
	const { view, manage } = held.can;
	const reading = useAction(held);
	const [listed, setListed] = useState<Accounts>();
	const [opened, setOpened] = useState<OpenedSignIn>();
	const { overlap } = reading;
	const load = useCallback(async () => {
		if (view === undefined) return;
		const result = await overlap((ctx) => view.listAccounts({}, ctx));
		if (result.kind !== "done") return;
		setListed(result.value);
		setOpened((now) =>
			result.value.accounts.some((one) => one.email === now?.email && one.signedIn) ? undefined : now,
		);
	}, [overlap, view]);
	useEffect(() => {
		void load();
	}, [load]);
	const waiting = opened !== undefined;
	useEffect(() => {
		if (!waiting) return;
		const every = setInterval(() => void load(), READ_AGAIN_MS);
		return () => clearInterval(every);
	}, [waiting, load]);
	if (view === undefined) return null;
	return (
		<div className={styles.settings}>
			{listed === undefined ? (
				reading.pending && <Text>{t("loading")}</Text>
			) : (
				<>
					<ErrorLine text={listed.problem === "" ? undefined : listed.problem} />
					{listed.accounts.length === 0 && listed.problem === "" && (
						<Text>{t("noAccounts", listed.configPath)}</Text>
					)}
					<ul aria-label={t("accounts")} className={styles.accounts}>
						{listed.accounts.map((account) => (
							<AccountRow
								account={account}
								held={held}
								key={account.email}
								manage={readOnly ? undefined : manage}
								onSignedOut={load}
								onSignInOpened={(url) => setOpened({ email: account.email, url })}
								signInUrl={opened?.email === account.email ? opened.url : undefined}
							/>
						))}
					</ul>
					{waiting && <Text>{t("signInHint")}</Text>}
					<Text>{t("kept")}</Text>
				</>
			)}
			<ErrorLine text={reading.error} />
		</div>
	);
}
