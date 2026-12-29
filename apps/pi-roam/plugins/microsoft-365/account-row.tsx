// One account in the connection's Settings. Its calls are its own: one still out, or refused, leaves the other rows as
// they are. Microsoft's page opens through a link the person presses: no popup to block.

import { Button, ButtonLink, Text } from "@earendil-works/elanor-react";
import { ErrorLine, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./account-row.module.css";
import type { Account, Microsoft365Kind } from "./contract.ts";
import { messages } from "./messages.ts";

type HeldConnection = ThingSettingsProps<typeof Microsoft365Kind>["held"];

type AccountRowProps = {
	readonly account: Account;
	readonly held: HeldConnection;
	/** What signs accounts in and out; `undefined`: the reader may only look. */
	readonly manage: HeldConnection["can"]["manage"];
	/** Microsoft's page for the sign-in this account started (`undefined`: none waits). */
	readonly signInUrl: string | undefined;
	readonly onSignInOpened: (url: string) => void;
	readonly onSignedOut: () => void;
};

/** An account, whether it is signed in, and the one thing to do about it. */
export function AccountRow({ account, held, manage, signInUrl, onSignInOpened, onSignedOut }: AccountRowProps) {
	const { t } = useMessages(messages);
	const { error, pending, run } = useAction(held);
	const { email, signedIn } = account;
	const signIn = async (connection: NonNullable<typeof manage>) => {
		const result = await run((ctx) => connection.startSignIn({ email }, ctx));
		if (result.kind === "done") onSignInOpened(result.value.url);
	};
	const signOut = async (connection: NonNullable<typeof manage>) => {
		const result = await run((ctx) => connection.signOut({ email }, ctx));
		if (result.kind === "done") onSignedOut();
	};
	return (
		<li className={styles.account}>
			<span className={styles.email}>{email}</span>
			<Text>{signedIn ? t("signedIn") : t("signedOut")}</Text>
			{manage !== undefined &&
				(signedIn ? (
					<Button onClick={() => void signOut(manage)} pending={pending}>
						{t("signOut")}
					</Button>
				) : signInUrl !== undefined ? (
					<ButtonLink hierarchy="primary" href={signInUrl} rel="noreferrer" target="_blank">
						{t("openSignIn")}
					</ButtonLink>
				) : (
					<Button hierarchy="primary" onClick={() => void signIn(manage)} pending={pending}>
						{t("signIn")}
					</Button>
				))}
			{error !== undefined && (
				<div className={styles.problem}>
					<ErrorLine text={error} />
				</div>
			)}
		</li>
	);
}
