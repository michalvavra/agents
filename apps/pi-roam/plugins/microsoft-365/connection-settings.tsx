// The connection's Settings part: its accounts, each a row with its own sign-in, and a sheet to add or change one. The
// list is live, so a sign-in finished in another tab shows by itself. A row's calls are its own: one still out, or
// refused, leaves the other rows as they are. Microsoft's page opens through a link the person presses: no popup to block.

import { Button, ButtonLink, IconButton, Stack } from "@earendil-works/elanor-react";
import {
	type Access,
	ActionRow,
	AddIcon,
	CloseIcon,
	ConfirmPopover,
	EditIcon,
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useNarrowViewport,
	useSheet,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { AccountSheet } from "./account-sheet.tsx";
import styles from "./connection-settings.module.css";
import type { ConfiguredAccount, Microsoft365Kind } from "./contract.ts";
import { messages } from "./messages.ts";

/** The connection as those who may change its accounts hold it. */
export type ManagedConnection = Access<typeof Microsoft365Kind.contract, "manage">;

const SHEET = "account";

/** The sign-in a person was given the page of: the connection has one waiting at a time, for an account as it was. */
type OpenedSignIn = { readonly account: ConfiguredAccount; readonly url: string };

type SettingsProps = Pick<ThingSettingsProps<typeof Microsoft365Kind>, "held" | "readOnly">;

/** The accounts of a connection; those who may manage it add, change, remove and sign them in and out. */
export function ConnectionSettings({ held, readOnly }: SettingsProps) {
	const { t } = useMessages(messages);
	const accounts = useWatch(held.can.view?.accounts);
	const manage = readOnly ? undefined : held.can.manage;
	const sheet = useSheet();
	// Whose sheet is open: an email, or `null` for a new account.
	const [editing, setEditing] = useState<string | null>(null);
	const [opened, setOpened] = useState<OpenedSignIn>();
	const edited = accounts?.find(({ email }) => email === editing);
	// The account went, or the right to change it, while its sheet was open.
	const orphaned = manage === undefined || (editing !== null && edited === undefined);
	useEffect(() => {
		if (orphaned) sheet.close();
	}, [orphaned, sheet]);
	if (accounts === undefined) return null;
	// Finished, or its account changed or went: nothing waits any more.
	if (opened !== undefined && !accounts.some((account) => isSameSignedOut(account, opened.account))) {
		setOpened(undefined);
	}
	const openSheet = (email: string | null) => {
		setEditing(email);
		sheet.open(SHEET);
	};
	return (
		<Stack align="stretch" data-microsoft-365-settings="" gap="small">
			<RowHeading>{t("accounts")}</RowHeading>
			{accounts.length === 0 && <RowNote>{t("noAccounts")}</RowNote>}
			<RowList>
				{accounts.map((account) => (
					<AccountRow
						account={account}
						key={account.email}
						manage={manage}
						onEdit={() => openSheet(account.email)}
						onSignInOpened={(url) => setOpened({ account, url })}
						signInUrl={opened?.account.email === account.email ? opened.url : undefined}
					/>
				))}
				{manage !== undefined && (
					<ActionRow Icon={AddIcon} label={t("addAccount")} onChoose={() => openSheet(null)} />
				)}
			</RowList>
			{opened !== undefined && <RowNote>{t("signInHint")}</RowNote>}
			<RowNote>{t("kept")}</RowNote>
			{manage !== undefined && !orphaned && sheet.isOpen(SHEET) && (
				<AccountSheet account={edited} manage={manage} onClose={sheet.close} />
			)}
		</Stack>
	);
}

function isSameSignedOut(now: ConfiguredAccount, then: ConfiguredAccount): boolean {
	return (
		!now.signedIn &&
		now.email === then.email &&
		now.clientId === then.clientId &&
		now.tenant === then.tenant &&
		now.redirectUri === then.redirectUri
	);
}

type AccountRowProps = {
	readonly account: ConfiguredAccount;
	/** `undefined`: the reader may only look. */
	readonly manage: ManagedConnection | undefined;
	/** Microsoft's page for the sign-in this account started (`undefined`: none waits). */
	readonly signInUrl: string | undefined;
	readonly onSignInOpened: (url: string) => void;
	readonly onEdit: () => void;
};

/** An account, whether it is signed in, and what may be done about it. */
function AccountRow({ account, manage, signInUrl, onSignInOpened, onEdit }: AccountRowProps) {
	const { t } = useMessages(messages);
	const { error, pending, run } = useAction(manage);
	const { email, signedIn } = account;
	// Beside a long address the actions have no room on a phone: a row cuts what doesn't fit.
	const isNarrow = useNarrowViewport();
	const signIn = async (connection: ManagedConnection) => {
		const result = await run((ctx) => connection.startSignIn({ email }, ctx));
		if (result.kind === "done") onSignInOpened(result.value.url);
	};
	const actions = manage !== undefined && (
		<Stack align="center" direction="row" gap="xxSmall" wrap="wrap">
			{signedIn ? (
				<Button
					hierarchy="secondary"
					onClick={() => void run((ctx) => manage.signOut({ email }, ctx))}
					pending={pending}
				>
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
			)}
			<IconButton aria-label={t("editAccount", email)} onClick={onEdit}>
				<EditIcon />
			</IconButton>
			<ConfirmPopover
				act={t("remove")}
				onConfirm={async (ctx) => {
					await manage.removeAccount({ email }, ctx);
				}}
				text={signedIn ? t("removeSignedIn") : t("removeSignedOut")}
				title={t("removeTitle", email)}
				trigger={
					<IconButton aria-label={t("removeAccount", email)} semantic="negative">
						<CloseIcon />
					</IconButton>
				}
			/>
		</Stack>
	);
	return (
		<ValueRow
			control={isNarrow ? undefined : actions}
			data={{ "data-microsoft-365-account": email }}
			description={
				<>
					{signedIn ? t("signedIn") : t("signedOut")}
					{isNarrow && actions}
					<ErrorLine text={error} />
				</>
			}
			label={<span className={styles.email}>{email}</span>}
		/>
	);
}
