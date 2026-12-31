// Microsoft 365 (`michalvavra.microsoft-365.connection`): one thing in the Pi, seeded at Global. It calls Microsoft
// Graph as the accounts people add on its Settings face, their sign-ins kept in Pi's Secrets. Data only: every
// facet imports it, and other plugins do.

import { arr, bool, type IdOf, nul, obj, opt, participant, type Static, str } from "@earendil-works/pi-roam/v1";
import { Account, Microsoft365KindV3, SendAnswer, SendPreview } from "./contract-history.ts";
import { messages } from "./messages.ts";
import { APPROVAL_CHARS_MAX } from "./own.ts";
import { microsoft365Plugin } from "./plugin.ts";

// Unchanged since the version that brought them.
export {
	Account,
	DraftMade,
	EventRow,
	EventsAnswer,
	FoundMail,
	GraphAnswer,
	GraphRead,
	GraphWrite,
	MailAnswer,
	MailRow,
	MailSearch,
	NewDraft,
	ReplyDraft,
	SendAnswer,
	SendPreview,
	Sent,
	Thread,
} from "./contract-history.ts";

/** An account as a list of them gives it. */
export const Accounts = obj({ accounts: arr(Account) });
export type Accounts = Static<typeof Accounts>;

/** An account as Settings shows it: the app in Microsoft Entra it signs in through, and whether it is signed in. */
export const ConfiguredAccount = obj({ email: str(), clientId: str(), tenant: str(), signedIn: bool() });
export type ConfiguredAccount = Static<typeof ConfiguredAccount>;

const AccountEmail = str({ min: 1, max: 320 });
const ClientIdText = str({ max: 100 });
/** A directory's id or domain, or one of Microsoft's own words; `""`: "common". Checked by `account-fields.ts`. */
const TenantText = str({ max: 253 });

/** An account to add, as typed. */
export const NewAccount = obj({ email: AccountEmail, clientId: ClientIdText, tenant: TenantText });
export type NewAccount = Static<typeof NewAccount>;

/** A change of the account `email`: what is left out stays. */
export const AccountChange = obj({ email: AccountEmail, clientId: opt(ClientIdText), tenant: opt(TenantText) });
export type AccountChange = Static<typeof AccountChange>;

/**
 * The connection. Version 4: its accounts are its own, set by who may sign them in (`manage`, people only), and live
 * for who may see them; no config file any more.
 */
export const Microsoft365Kind = Microsoft365KindV3.evolve((e) =>
	e
		.addState("accounts", arr(ConfiguredAccount))
		.result("listAccounts", Accounts)
		.addMethod("addAccount", NewAccount, nul())
		.addMethod("editAccount", AccountChange, nul())
		.addMethod("removeAccount", obj({ email: AccountEmail }), nul())
		.changeTick("view", { gives: ["accounts", "listAccounts", "listUnreadMail", "listEvents"] })
		.changeTick("manage", {
			gives: ["view", "addAccount", "editAccount", "removeAccount", "startSignIn", "signOut"],
		}),
);

/** A connection's id. */
export type Microsoft365Id = IdOf<typeof Microsoft365Kind>;
/** A connection's id, as tools take it. */
export const Microsoft365Id = str<Microsoft365Id>();

/** Run this change at Microsoft? A person in the session answers. */
export const WriteApproval = microsoft365Plugin.request("write", {
	version: 1,
	input: obj({ call: str({ max: APPROVAL_CHARS_MAX }) }),
	answer: obj({ allow: bool() }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("approvalTitle"),
	describe: ({ call }) => call,
	waiting: "Waiting for a person to approve the change in Microsoft 365",
});

/** Send this mail? A person in the session answers with the mail as it should go, or declines. */
export const SendApproval = microsoft365Plugin.request("send", {
	version: 1,
	input: SendPreview,
	answer: SendAnswer,
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("sendTitle"),
	describe: ({ to, cc, bcc, subject }) => `${[...to, ...cc, ...bcc].join(", ")}: ${subject}`,
	waiting: "Waiting for a person to approve the mail",
});
