// Microsoft 365 (`michalvavra.microsoft-365.connection`): one thing in the Pi, seeded at Global. It calls Microsoft
// Graph as the accounts people add on its Settings face, their sign-ins kept in Pi's Secrets. Data only: every
// facet imports it, and other plugins do.

import { arr, bool, type IdOf, obj, opt, participant, type Static, str } from "@earendil-works/pi-roam/v1";
import {
	AccountChangeFields,
	ConfiguredAccountFields,
	Microsoft365KindV4,
	NewAccountFields,
	SendAnswer,
	SendPreview,
} from "./contract-history.ts";
import { messages } from "./messages.ts";
import { APPROVAL_CHARS_MAX } from "./own.ts";
import { microsoft365Plugin } from "./plugin.ts";

// Unchanged since the version that brought them.
export {
	Account,
	Accounts,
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

/**
 * An account as Settings shows it: the app in Microsoft Entra it signs in through, the address its sign-in comes back to
 * (`""`: the default one), and whether it is signed in.
 */
export const ConfiguredAccount = obj({ ...ConfiguredAccountFields, redirectUri: str() });
export type ConfiguredAccount = Static<typeof ConfiguredAccount>;

/** An address on the machine Pi runs on; `""`: the default one. Checked by `account-fields.ts`, with a lower limit. */
const RedirectUriText = str({ max: 2000 });

/** An account to add, as typed. */
export const NewAccount = obj({ ...NewAccountFields, redirectUri: RedirectUriText });
export type NewAccount = Static<typeof NewAccount>;

/** A change of the account `email`: what is left out stays. */
export const AccountChange = obj({ ...AccountChangeFields, redirectUri: opt(RedirectUriText) });
export type AccountChange = Static<typeof AccountChange>;

/** The connection. Version 5: each account may name the redirect URI its app registered. */
export const Microsoft365Kind = Microsoft365KindV4.evolve((e) =>
	e.state("accounts", arr(ConfiguredAccount)).args("addAccount", NewAccount).args("editAccount", AccountChange),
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
