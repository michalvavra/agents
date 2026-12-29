// One account in the connection's Settings. Its calls are its own: one still out, or refused, leaves the other rows as
// they are. Microsoft's page opens through a link the person presses: no popup to block.

import { Button, ButtonLink, IconButton, Stack } from "@earendil-works/elanor-react";
import {
	type Access,
	CloseIcon,
	ConfirmPopover,
	EditIcon,
	ErrorLine,
	useAction,
	useMessages,
	useNarrowViewport,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import styles from "./account-row.module.css";
import type { ConfiguredAccount, Microsoft365Kind } from "./contract.ts";
import { messages } from "./messages.ts";

/** The connection as those who may change its accounts hold it. */
export type ManagedConnection = Access<typeof Microsoft365Kind.contract, "manage">;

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
export function AccountRow({ account, manage, signInUrl, onSignInOpened, onEdit }: AccountRowProps) {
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
