// The sheet that adds an account or changes how one signs in: its app, and the address the browser comes back to. What
// is wrong is said at its field, before anything is sent; the server checks again. An account's email is what it is:
// another one is another account.

import { Button, Field, Form, Input, Notice, Stack, Text } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	RowList,
	SheetFrame,
	useAction,
	useMessages,
	useNarrowViewport,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SettingsDetailSheet } from "@earendil-works/pi-roam/v1/web/things";
import { useState } from "react";
import { parseClientId, parseRedirectUri, parseTenant, TENANT_DEFAULT } from "./account-fields.ts";
import type { ManagedConnection } from "./connection-settings.tsx";
import type { ConfiguredAccount } from "./contract.ts";
import { isEmailAddress } from "./email-address.ts";
import { messages } from "./messages.ts";
import { REDIRECT_URI_DEFAULT } from "./own.ts";

type AccountSheetProps = {
	/** The account to change as it is now; `undefined`: a new one. */
	readonly account: ConfiguredAccount | undefined;
	readonly manage: ManagedConnection;
	readonly onClose: () => void;
};

type FieldName = "email" | "clientId" | "tenant" | "redirectUri";
type FieldProblems = Partial<Record<FieldName, string>>;

/** What an empty field stands for, shown in it. */
const PLACEHOLDERS: Partial<Record<FieldName, string>> = {
	tenant: TENANT_DEFAULT,
	redirectUri: REDIRECT_URI_DEFAULT,
};

/** The form, in Pi's sheet: beside the page on a wide viewport, over it on a phone. */
export function AccountSheet({ account, manage, onClose }: AccountSheetProps) {
	const { t } = useMessages(messages);
	const Frame = useNarrowViewport() ? SettingsDetailSheet : SheetFrame;
	const saving = useAction(manage);
	const [typed, setTyped] = useState({
		email: "",
		clientId: account?.clientId ?? "",
		tenant: account?.tenant ?? "",
		redirectUri: account?.redirectUri ?? "",
	});
	const [problems, setProblems] = useState<FieldProblems>({});
	const clientId = parseClientId(typed.clientId);
	const tenant = parseTenant(typed.tenant);
	const redirectUri = parseRedirectUri(typed.redirectUri);
	// Another spelling of what is saved is no change; the server takes it so too.
	const isChanged = (name: Exclude<FieldName, "email">, parsed: string | undefined) =>
		account === undefined || (typed[name].trim() !== account[name] && parsed !== account[name]);
	const clientIdChanged = isChanged("clientId", clientId);
	const tenantChanged = isChanged("tenant", tenant);
	const redirectUriChanged = isChanged("redirectUri", redirectUri);
	const appChanged = clientIdChanged || tenantChanged;
	const unchanged = !appChanged && !redirectUriChanged;
	const signsOut = account?.signedIn === true && appChanged;
	const save = async () => {
		if (unchanged || saving.pending) return;
		const email = typed.email.trim();
		const found: FieldProblems = {
			...(account !== undefined || isEmailAddress(email) ? {} : { email: t("badAddress", email) }),
			...(clientIdChanged && clientId === undefined ? { clientId: t("badClientId") } : {}),
			...(tenantChanged && tenant === undefined ? { tenant: t("badTenant") } : {}),
			...(redirectUriChanged && redirectUri === undefined ? { redirectUri: t("badRedirectUri") } : {}),
		};
		setProblems(found);
		if (Object.keys(found).length > 0) return;
		const result = await saving.run((ctx) =>
			account === undefined
				? manage.addAccount({ ...typed, email }, ctx)
				: manage.editAccount(
						{
							email: account.email,
							...(clientIdChanged ? { clientId: typed.clientId } : {}),
							...(tenantChanged ? { tenant: typed.tenant } : {}),
							...(redirectUriChanged ? { redirectUri: typed.redirectUri } : {}),
						},
						ctx,
					),
		);
		if (result.kind === "done") onClose();
	};
	const field = (name: FieldName, label: string, hint?: string) => (
		<Field.Root invalid={problems[name] !== undefined}>
			<Field.Label>{label}</Field.Label>
			<Input
				autoCapitalize="none"
				autoComplete="off"
				inputMode={name === "email" ? "email" : undefined}
				onValueChange={(value: string) => {
					setTyped((now) => ({ ...now, [name]: value }));
					setProblems((now) => ({ ...now, [name]: undefined }));
				}}
				placeholder={PLACEHOLDERS[name]}
				readOnly={saving.pending}
				spellCheck={false}
				value={typed[name]}
			/>
			{hint === undefined ? null : <Field.Description>{hint}</Field.Description>}
			{problems[name] === undefined ? null : <Field.Error match>{problems[name]}</Field.Error>}
		</Field.Root>
	);
	return (
		<Frame
			onClose={() => {
				if (!saving.pending) onClose();
			}}
			title={account === undefined ? t("addTitle") : t("editTitle")}
		>
			<Form onFormSubmit={() => void save()}>
				<Stack align="stretch" gap="medium">
					{/* One that can't be used is not one to register: its field says so. */}
					<Text>{t("appHelp", redirectUri || REDIRECT_URI_DEFAULT)}</Text>
					{account === undefined ? (
						field("email", t("email"))
					) : (
						<RowList>
							<ValueRow label={t("email")} value={account.email} />
						</RowList>
					)}
					{field("clientId", t("clientId"))}
					{field("tenant", t("tenant"), t("tenantHint"))}
					{field("redirectUri", t("redirectUri"), t("redirectUriHint"))}
					{signsOut && (
						<Notice.Root live semantic="warning">
							<Notice.Icon />
							<Notice.Title>{t("editSignsOut", account.email)}</Notice.Title>
						</Notice.Root>
					)}
					<ErrorLine text={saving.error} />
					<Stack align="end">
						<Stack direction="row" gap="small">
							<Button disabled={saving.pending} hierarchy="secondary" onClick={onClose} type="button">
								{t("cancel")}
							</Button>
							<Button disabled={unchanged} pending={saving.pending} type="submit">
								{account === undefined ? t("add") : signsOut ? t("saveSignsOut") : t("save")}
							</Button>
						</Stack>
					</Stack>
				</Stack>
			</Form>
		</Frame>
	);
}
