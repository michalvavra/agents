// The connection's Settings part: each account with its sign-in. Signing in opens Microsoft's page through a link the
// person presses (no popup to block), and the list is read again until it is done.
import { Button, ButtonLink, Text } from "@earendil-works/elanor-react";
import { ErrorLine, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useState } from "react";
import styles from "./connection-settings.module.css";
import type { Accounts, Microsoft365Kind } from "./contract.ts";
import { messages } from "./messages.ts";

const READ_AGAIN_MS = 2_000;

export function ConnectionSettings({ held, readOnly }: ThingSettingsProps<typeof Microsoft365Kind, readonly []>) {
	const { t } = useMessages(messages);
	const { view } = held.can;
	const manage = readOnly ? undefined : held.can.manage;
	const reading = useAction(held);
	const acting = useAction(held);
	const [listed, setListed] = useState<Accounts>();
	const [opened, setOpened] = useState<{ readonly email: string; readonly url: string }>();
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
	const signIn = async (email: string) => {
		if (manage === undefined) return;
		const result = await acting.run((ctx) => manage.startSignIn({ email }, ctx));
		if (result.kind === "done") setOpened({ email, url: result.value.url });
	};
	const signOut = async (email: string) => {
		if (manage === undefined) return;
		const result = await acting.run((ctx) => manage.signOut({ email }, ctx));
		if (result.kind === "done") await load();
	};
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
						{listed.accounts.map(({ email, signedIn }) => (
							<li className={styles.account} key={email}>
								<span className={styles.email}>{email}</span>
								<Text>{signedIn ? t("signedIn") : t("signedOut")}</Text>
								{manage !== undefined &&
									(signedIn ? (
										<Button onClick={() => signOut(email)} pending={acting.pending}>
											{t("signOut")}
										</Button>
									) : opened?.email === email ? (
										<ButtonLink hierarchy="primary" href={opened.url} rel="noreferrer" target="_blank">
											{t("openSignIn")}
										</ButtonLink>
									) : (
										<Button hierarchy="primary" onClick={() => signIn(email)} pending={acting.pending}>
											{t("signIn")}
										</Button>
									))}
							</li>
						))}
					</ul>
					{waiting && <Text>{t("signInHint")}</Text>}
					<Text>{t("kept")}</Text>
				</>
			)}
			<ErrorLine text={acting.error ?? reading.error} />
		</div>
	);
}
