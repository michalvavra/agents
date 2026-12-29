// Microsoft 365 (`michalvavra.microsoft-365.connection`): one thing in the Pi, seeded at Global. It calls Microsoft
// Graph as the accounts of `~/.pi/microsoft-365/config.json`, their sign-ins kept in Pi's Secrets. Data only: every
// facet imports it, and other plugins do.
import {
	admin,
	agentTool,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	type JsonValue,
	lit,
	map,
	method,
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
import { microsoft365Plugin } from "./plugin.ts";

const Email = str({ min: 3, max: 320 });

/** An account in the config: whether it is signed in. */
export const Account = obj({ email: str(), signedIn: bool() });
export type Account = Static<typeof Account>;

/** The accounts, and the config file's problem in words (`""`: none). */
export const Accounts = obj({ accounts: arr(Account), configPath: str(), problem: str() });
export type Accounts = Static<typeof Accounts>;

const Query = map(str());
const Account365 = opt(Email);

/** What a Graph call answers: Graph's status and headers, and its body as `bodyEncoding` says. */
export const GraphAnswer = obj({
	account: str(),
	status: int(),
	headers: map(str()),
	bodyEncoding: union([lit("json"), lit("text"), lit("base64"), lit("empty")]),
	body: unknown() as Schema<JsonValue>,
});
export type GraphAnswer = Static<typeof GraphAnswer>;

/** A read: a path under Graph's v1.0 (`/beta/…` for beta, or an `@odata.nextLink`). */
export const GraphRead = obj({
	path: str({ min: 1, max: 8000 }),
	query: opt(Query),
	headers: opt(map(str())),
	account: Account365,
});
export type GraphRead = Static<typeof GraphRead>;

/** A change: anything but a GET. */
export const GraphWrite = obj({
	method: union([lit("POST"), lit("PATCH"), lit("PUT"), lit("DELETE")]),
	path: str({ min: 1, max: 8000 }),
	query: opt(Query),
	headers: opt(map(str())),
	body: opt(unknown()),
	account: Account365,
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

/** A page of rows, or that no account is signed in. */
export const MailAnswer = union([
	obj({ kind: lit("mail"), rows: arr(MailRow), more: bool() }),
	obj({ kind: lit("signIn") }),
]);
export type MailAnswer = Static<typeof MailAnswer>;
export const EventsAnswer = union([obj({ kind: lit("events"), rows: arr(EventRow) }), obj({ kind: lit("signIn") })]);
export type EventsAnswer = Static<typeof EventsAnswer>;

/** A mail's longest text: what a person is shown whole before it goes. */
export const TEXT_CHARS_MAX = 20_000;
/** How much of the quoted mail a person is shown. */
export const QUOTE_CHARS_MAX = 10_000;
export const RECIPIENTS_MAX = 200;

const Approval = str<RequestId>({ min: 1, max: 200 });
const Emails = arr(Email, { max: RECIPIENTS_MAX });
const GraphId = str({ min: 1, max: 1000 });
const Subject = str({ max: 1000 });
const MailText = str({ max: TEXT_CHARS_MAX });

const SEARCH = {
	query: opt(str({ min: 1, max: 1000 })),
	folder: opt(str({ min: 1, max: 1000 })),
	unread: opt(bool()),
	top: opt(int({ min: 1, max: 50 })),
	next: opt(str({ min: 1, max: 8000 })),
	account: Account365,
};
const MailSearchV2 = obj(SEARCH);
export const MailSearch = obj({
	...SEARCH,
	/** Only mail received at or after this instant (ISO). */
	since: opt(str({ min: 10, max: 40 })),
	/** Gives each mail's text in place of its preview. */
	texts: opt(bool()),
	/** Gives each mail's address in Outlook. */
	links: opt(bool()),
});
export type MailSearch = Static<typeof MailSearch>;

const FOUND = {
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
	rows: arr(obj({ ...FOUND, preview: str(), link: str() })),
	next: str(),
});
export const FoundMail = obj({
	account: str(),
	rows: arr(
		obj({
			...FOUND,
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

export const NewDraft = obj({
	to: Emails,
	cc: opt(Emails),
	bcc: opt(Emails),
	subject: Subject,
	text: MailText,
	account: Account365,
});
export type NewDraft = Static<typeof NewDraft>;

export const ReplyDraft = obj({ message: GraphId, text: MailText, all: opt(bool()), account: Account365 });
export type ReplyDraft = Static<typeof ReplyDraft>;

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
		listAccounts: method(obj({}), Accounts),
		listUnreadMail: method(obj({ page: int({ min: 0, max: 100 }), account: Account365 }), MailAnswer),
		listEvents: method(obj({ from: str({ max: 40 }), to: str({ max: 40 }), account: Account365 }), EventsAnswer),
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
const Microsoft365KindV2 = Microsoft365KindV1.evolve((e) =>
	e
		.addMethod("searchMail", MailSearchV2, FoundMailV2)
		.addMethod("readThread", obj({ message: GraphId, account: Account365 }), Thread)
		.addMethod("draftMail", NewDraft, DraftMade)
		.addMethod("draftReply", ReplyDraft, DraftMade)
		.addMethod("previewDraft", obj({ draft: GraphId, account: Account365 }), SendPreview)
		.addMethod("sendDraft", obj({ approval: Approval }), Sent)
		.changeTick("graphRead", { gives: ["read", "listAccounts", "searchMail", "readThread"] })
		.changeTick("graphWrite", { gives: ["write", "draftMail", "draftReply", "previewDraft", "sendDraft"] }),
);

/** Version 3: a search gives the mails' texts, so what is new takes one call. */
export const Microsoft365Kind = Microsoft365KindV2.evolve((e) => e.method("searchMail", MailSearch, FoundMail));

export type Microsoft365Id = IdOf<typeof Microsoft365Kind>;
export const Microsoft365Id = str<Microsoft365Id>();

/** The write tool's installed name: what its approval gate matches. */
export const WRITE_TOOL = agentTool(Microsoft365Kind.name, "write");

export const SEND_TOOL = agentTool(Microsoft365Kind.name, "send-draft");

/** The longest call a person is shown whole. */
export const APPROVAL_CHARS_MAX = 20_000;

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
