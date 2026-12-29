// Microsoft 365 (`michalvavra.microsoft-365.connection`): one thing in the Pi, seeded at Global. It calls Microsoft
// Graph as the accounts of `~/.pi/microsoft-365/config.json`, their sign-ins kept in Pi's Secrets. Data only: every
// facet imports it, and other plugins do.

import { arr, bool, type IdOf, obj, opt, participant, type Static, str } from "@earendil-works/pi-roam/v1";
import { FoundMailFields, MailSearchFields, Microsoft365KindV2, SendAnswer, SendPreview } from "./contract-history.ts";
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
	GraphAnswer,
	GraphRead,
	GraphWrite,
	MailAnswer,
	MailRow,
	NewDraft,
	ReplyDraft,
	SendAnswer,
	SendPreview,
	Sent,
	Thread,
} from "./contract-history.ts";

/** What a search looks for; every field narrows it. */
export const MailSearch = obj({
	...MailSearchFields,
	/** Only mail received at or after this instant (ISO). */
	since: opt(str({ min: 10, max: 40 })),
	/** Gives each mail's text in place of its preview. */
	texts: opt(bool()),
	/** Gives each mail's address in Outlook. */
	links: opt(bool()),
});
export type MailSearch = Static<typeof MailSearch>;

/** A page of found mail, the newest first. */
export const FoundMail = obj({
	account: str(),
	rows: arr(
		obj({
			...FoundMailFields,
			preview: opt(str()),
			/** What the mail says, without what it quotes and its links' addresses. */
			text: opt(str()),
			/** `text` is only its start: read_thread gives it whole. */
			cut: opt(bool()),
			link: opt(str()),
		}),
	),
	/** The next page, given back as `next` (`""`: none). */
	next: str(),
});
export type FoundMail = Static<typeof FoundMail>;

/** The connection. Version 3: a search gives the mails' texts, so what is new takes one call. */
export const Microsoft365Kind = Microsoft365KindV2.evolve((e) => e.method("searchMail", MailSearch, FoundMail));

/** A connection's id. */
export type Microsoft365Id = IdOf<typeof Microsoft365Kind>;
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
