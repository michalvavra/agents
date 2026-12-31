// The kind as versions 1 to 4 declared it, kept so what was made under them goes on under the next one, with the
// schemas of those versions that still hold (`contract.ts` gives them to everyone). Never changed: a schema that has to
// change is declared anew in `contract.ts`, which evolves the last version here.

import {
	admin,
	arr,
	bool,
	editor,
	int,
	type JsonValue,
	lit,
	map,
	method,
	nul,
	obj,
	opt,
	participant,
	type RequestId,
	type Schema,
	type Static,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { MAIL_RECIPIENTS_MAX, MAIL_TEXT_CHARS_MAX } from "./own.ts";
import { microsoft365Plugin } from "./plugin.ts";

const Email = str({ min: 3, max: 320 });

/** An account in the config: whether it is signed in. */
export const Account = obj({ email: str(), signedIn: bool() });
export type Account = Static<typeof Account>;

/** The accounts, and the config file's problem in words (`""`: none): what versions 1 to 3 answered. */
const AccountsV1 = obj({ accounts: arr(Account), configPath: str(), problem: str() });

const Query = map(str());
/** The account a call runs as; left out, the only one signed in. */
const AccountChoice = opt(Email);

/** What a Graph call answers: Graph's status and headers, and its body as `bodyEncoding` says. */
export const GraphAnswer = obj({
	account: str(),
	status: int(),
	headers: map(str()),
	bodyEncoding: union([lit("json"), lit("text"), lit("base64"), lit("empty")]),
	// Parsed from JSON or text by the server: always JSON, which `unknown()` can't say.
	body: unknown() as Schema<JsonValue>,
});
export type GraphAnswer = Static<typeof GraphAnswer>;

/** A read: a path under Graph's v1.0 (`/beta/…` for beta, or an `@odata.nextLink`). */
export const GraphRead = obj({
	path: str({ min: 1, max: 8000 }),
	query: opt(Query),
	headers: opt(map(str())),
	account: AccountChoice,
});
export type GraphRead = Static<typeof GraphRead>;

/** A change: anything but a GET. */
export const GraphWrite = obj({
	method: union([lit("POST"), lit("PATCH"), lit("PUT"), lit("DELETE")]),
	path: str({ min: 1, max: 8000 }),
	query: opt(Query),
	headers: opt(map(str())),
	body: opt(unknown()),
	account: AccountChoice,
});
export type GraphWrite = Static<typeof GraphWrite>;

/** An unread message, as a list shows it. `link` opens it in Outlook on the web (`""`: none). */
export const MailRow = obj({ id: str(), subject: str(), from: str(), preview: str(), receivedAt: str(), link: str() });
export type MailRow = Static<typeof MailRow>;

/** A calendar event; `start` and `end` are UTC instants (ISO), whole days for `allDay`. */
export const EventRow = obj({
	id: str(),
	subject: str(),
	start: str(),
	end: str(),
	allDay: bool(),
	where: str(),
	link: str(),
	joinLink: str(),
});
export type EventRow = Static<typeof EventRow>;

/** A page of unread mail, or that no account is signed in. */
export const MailAnswer = union([
	obj({ kind: lit("mail"), rows: arr(MailRow), more: bool() }),
	obj({ kind: lit("signIn") }),
]);
export type MailAnswer = Static<typeof MailAnswer>;

/** The events of a span of time, or that no account is signed in. */
export const EventsAnswer = union([obj({ kind: lit("events"), rows: arr(EventRow) }), obj({ kind: lit("signIn") })]);
export type EventsAnswer = Static<typeof EventsAnswer>;

const Approval = str<RequestId>({ min: 1, max: 200 });
const Emails = arr(Email, { max: MAIL_RECIPIENTS_MAX });
const GraphId = str({ min: 1, max: 1000 });
const Subject = str({ max: 1000 });
const MailText = str({ max: MAIL_TEXT_CHARS_MAX });

/** What version 2's search took, and every later one takes. */
export const MailSearchFields = {
	query: opt(str({ min: 1, max: 1000 })),
	folder: opt(str({ min: 1, max: 1000 })),
	unread: opt(bool()),
	top: opt(int({ min: 1, max: 50 })),
	next: opt(str({ min: 1, max: 8000 })),
	account: AccountChoice,
};
const MailSearchV2 = obj(MailSearchFields);

/** What version 2 gave of each found mail, and every later one gives. */
export const FoundMailFields = {
	id: str(),
	subject: str(),
	from: str(),
	to: arr(str()),
	receivedAt: str(),
	unread: bool(),
	draft: bool(),
	hasAttachments: bool(),
};
const FoundMailV2 = obj({
	account: str(),
	rows: arr(obj({ ...FoundMailFields, preview: str(), link: str() })),
	next: str(),
});

/** A conversation, oldest first; each mail's `text` leaves out what it quotes. */
export const Thread = obj({
	account: str(),
	messages: arr(
		obj({
			id: str(),
			subject: str(),
			from: str(),
			to: arr(str()),
			cc: arr(str()),
			receivedAt: str(),
			draft: bool(),
			hasAttachments: bool(),
			text: str(),
			cut: bool(),
			link: str(),
		}),
	),
	more: bool(),
});
export type Thread = Static<typeof Thread>;

/** A new mail to save as a draft. */
export const NewDraft = obj({
	to: Emails,
	cc: opt(Emails),
	bcc: opt(Emails),
	subject: Subject,
	text: MailText,
	account: AccountChoice,
});
export type NewDraft = Static<typeof NewDraft>;

/** A reply to `message` to save as a draft; `all`: to everyone on it. */
export const ReplyDraft = obj({ message: GraphId, text: MailText, all: opt(bool()), account: AccountChoice });
export type ReplyDraft = Static<typeof ReplyDraft>;

/** A saved draft: its id, and its address in Outlook (`""`: none). */
export const DraftMade = obj({ account: str(), draft: str(), link: str() });
export type DraftMade = Static<typeof DraftMade>;

/** A draft as a person sees it before it goes. `digest` is of all of it: another one is another draft. */
export const SendPreview = obj({
	draft: GraphId,
	account: str(),
	digest: str(),
	from: str(),
	replyTo: arr(str()),
	to: arr(str()),
	cc: arr(str()),
	bcc: arr(str()),
	subject: str(),
	text: str(),
	/** Whether `text` may be edited here: it has no formatting an edit would lose. */
	plain: bool(),
	quote: str(),
	quoteCut: bool(),
	attachments: arr(obj({ name: str(), size: int() })),
	link: str(),
});
export type SendPreview = Static<typeof SendPreview>;

/** The mail a person said to send: the draft they saw, with their edits. */
export const SendAnswer = obj({
	draft: GraphId,
	account: str(),
	digest: str(),
	to: Emails,
	cc: Emails,
	bcc: Emails,
	subject: Subject,
	text: MailText,
});
export type SendAnswer = Static<typeof SendAnswer>;

/** What was sent, as the person left it; `edited`: they changed the draft first. */
export const Sent = obj({
	account: str(),
	to: arr(str()),
	cc: arr(str()),
	bcc: arr(str()),
	subject: str(),
	text: str(),
	edited: bool(),
});
export type Sent = Static<typeof Sent>;

/**
 * The connection. Its ticks: Read (agents at Participant) calls Graph with GET; Write (agents at Participant) the rest,
 * each call approved by a person first (`worker.ts`); View (people at Editor) lists unread mail and events for apps;
 * Manage (people at Admin) signs accounts in and out.
 */
const Microsoft365KindV1 = microsoft365Plugin.thing("connection", {
	version: 1,
	state: {},
	methods: {
		read: method(GraphRead, GraphAnswer),
		write: method(GraphWrite, GraphAnswer),
		listAccounts: method(obj({}), AccountsV1),
		listUnreadMail: method(obj({ page: int({ min: 0, max: 100 }), account: AccountChoice }), MailAnswer),
		listEvents: method(obj({ from: str({ max: 40 }), to: str({ max: 40 }), account: AccountChoice }), EventsAnswer),
		startSignIn: method(obj({ email: Email }), obj({ url: str() })),
		signOut: method(obj({ email: Email })),
	},
	ticks: {
		graphRead: {
			label: messages.message("tickRead"),
			for: "agents",
			gives: ["read", "listAccounts"],
			atLeast: participant,
		},
		graphWrite: { label: messages.message("tickWrite"), for: "agents", gives: ["write"], atLeast: participant },
		view: {
			label: messages.message("tickView"),
			for: "people",
			gives: ["listAccounts", "listUnreadMail", "listEvents"],
			atLeast: editor,
		},
		manage: {
			label: messages.message("tickManage"),
			for: "people",
			gives: ["view", "startSignIn", "signOut"],
			atLeast: admin,
		},
	},
	seed: { name: "Microsoft 365", input: {} },
});

/** Version 2: mail tools of their own. A draft needs no approval; `sendDraft` takes the request a person answered. */
export const Microsoft365KindV2 = Microsoft365KindV1.evolve((e) =>
	e
		.addMethod("searchMail", MailSearchV2, FoundMailV2)
		.addMethod("readThread", obj({ message: GraphId, account: AccountChoice }), Thread)
		.addMethod("draftMail", NewDraft, DraftMade)
		.addMethod("draftReply", ReplyDraft, DraftMade)
		.addMethod("previewDraft", obj({ draft: GraphId, account: AccountChoice }), SendPreview)
		.addMethod("sendDraft", obj({ approval: Approval }), Sent)
		.changeTick("graphRead", { gives: ["read", "listAccounts", "searchMail", "readThread"] })
		.changeTick("graphWrite", { gives: ["write", "draftMail", "draftReply", "previewDraft", "sendDraft"] }),
);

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

/** Version 3: a search gives the mails' texts, so what is new takes one call. */
export const Microsoft365KindV3 = Microsoft365KindV2.evolve((e) => e.method("searchMail", MailSearch, FoundMail));

/** An account as a list of them gives it. */
export const Accounts = obj({ accounts: arr(Account) });
export type Accounts = Static<typeof Accounts>;

const AccountEmail = str({ min: 1, max: 320 });
const ClientIdText = str({ max: 100 });
/** A directory's id or domain, or one of Microsoft's own words; `""`: "common". Checked by `account-fields.ts`. */
const TenantText = str({ max: 253 });

/** What version 4 showed of each account in Settings, and every later one shows. */
export const ConfiguredAccountFields = { email: str(), clientId: str(), tenant: str(), signedIn: bool() };

/** What version 4 took of an account to add, and every later one takes. */
export const NewAccountFields = { email: AccountEmail, clientId: ClientIdText, tenant: TenantText };

/** What version 4 took of a change of the account `email`, and every later one takes. */
export const AccountChangeFields = { email: AccountEmail, clientId: opt(ClientIdText), tenant: opt(TenantText) };

/**
 * Version 4: its accounts are its own, set by who may sign them in (`manage`, people only), and live for who may see
 * them; no config file any more.
 */
export const Microsoft365KindV4 = Microsoft365KindV3.evolve((e) =>
	e
		.addState("accounts", arr(obj(ConfiguredAccountFields)))
		.result("listAccounts", Accounts)
		.addMethod("addAccount", obj(NewAccountFields), nul())
		.addMethod("editAccount", obj(AccountChangeFields), nul())
		.addMethod("removeAccount", obj({ email: AccountEmail }), nul())
		.changeTick("view", { gives: ["accounts", "listAccounts", "listUnreadMail", "listEvents"] })
		.changeTick("manage", {
			gives: ["view", "addAccount", "editAccount", "removeAccount", "startSignIn", "signOut"],
		}),
);
