// The connection's Settings part: its accounts, each a row with its own sign-in, and a sheet to add or change one. The
// list is live, so a sign-in finished in another tab shows by itself.

import { Stack } from "@earendil-works/elanor-react";
import {
	ActionRow,
	AddIcon,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useMessages,
	useSheet,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { AccountRow } from "./account-row.tsx";
import { AccountSheet } from "./account-sheet.tsx";
import type { ConfiguredAccount, Microsoft365Kind } from "./contract.ts";
import { messages } from "./messages.ts";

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
	return !now.signedIn && now.email === then.email && now.clientId === then.clientId && now.tenant === then.tenant;
}
