// The Usage thing (`michalvavra.usage.overview`, one per Pi, seeded at Global) and the shapes it serves: `snapshot` is
// what the subscription sources report, `sessions` what Pi Roam's own sessions used. Data only, so any host may load it.

import {
	admin,
	arr,
	EpochMs,
	editor,
	type IdOf,
	lit,
	method,
	nul,
	num,
	obj,
	opt,
	participant,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { usagePlugin } from "./plugin.ts";

/** A quota window of a subscription, 5 hours or a week of usage, as it stands. */
export const UsageWindow = obj({
	id: str(),
	/** The model or models it covers: "Claude", "Gemini". */
	name: str(),
	/** Its length: "5h", "7d". */
	period: str(),
	usedPercent: num({ min: 0, max: 100 }),
	resetsAt: opt(EpochMs),
	/** Its length in milliseconds, to compare the time passed with what is used. */
	windowMs: opt(num()),
});
export type UsageWindow = Static<typeof UsageWindow>;

/** A prepaid balance left, in its currency's major unit. */
export const UsageCredit = obj({ remaining: num(), currency: str() });
export type UsageCredit = Static<typeof UsageCredit>;

/** One subscription: its plan, its windows, its credit, and what went wrong reading it. */
export const UsageReport = obj({
	/** The source's id: also the provider Pi Roam's sessions name in their answers. */
	id: str(),
	title: str(),
	/** The page where a person manages the subscription. */
	manageUrl: opt(str()),
	plan: opt(str()),
	account: opt(str()),
	windows: arr(UsageWindow),
	credit: opt(UsageCredit),
	note: opt(str()),
	/** Why the newest read failed; the figures beside it are then the last good ones. */
	error: opt(str()),
	/** When the figures were read; 0: never. */
	checkedAt: EpochMs,
});
export type UsageReport = Static<typeof UsageReport>;

/** Every subscription's last reading; `checkedAt` is the newest one's. */
export const UsageSnapshot = obj({ reports: arr(UsageReport), checkedAt: EpochMs });
export type UsageSnapshot = Static<typeof UsageSnapshot>;

/** What reading a subscription gives. */
export type SubscriptionReading = Pick<UsageReport, "plan" | "account" | "credit" | "note" | "windows">;

const USED = {
	sessions: num(),
	answers: num(),
	tokens: num(),
	cached: num(),
	paid: num(),
	covered: num(),
	unpriced: num(),
};

/**
 * What some answers used. In dollars: `paid`, for providers billed by use, and `covered`, what the answers a
 * subscription covers would cost at API prices. `unpriced`: answers without a known price, in neither.
 */
export const UsedAmounts = obj(USED);
export type UsedAmounts = Static<typeof UsedAmounts>;

/** One line of a breakdown: `key` is a provider, a model, a folder (`""`: none), a weekday ("0" Monday) or a day part. */
export const StatRow = obj({ key: str(), ...USED });
export type StatRow = Static<typeof StatRow>;

/** A provider with its models, or a model with the providers it was used through. */
export const StatGroup = obj({ key: str(), ...USED, parts: arr(StatRow) });
export type StatGroup = Static<typeof StatGroup>;

/** One day with answers, as "2026-12-29" in the server's time zone, with its most used provider and model. */
export const StatDay = obj({ day: str(), provider: str(), model: str(), ...USED });
export type StatDay = Static<typeof StatDay>;

/** The last `days` days, whole and broken down. */
export const StatRange = obj({
	days: num(),
	total: UsedAmounts,
	providers: arr(StatGroup),
	models: arr(StatGroup),
	folders: arr(StatRow),
	weekdays: arr(StatRow),
	times: arr(StatRow),
});
export type StatRange = Static<typeof StatRange>;

/** What couldn't be read: every session (`all`), some of them, or only their folders. `detail` is for whoever fixes it. */
export const StatProblem = obj({
	what: union([lit("all"), lit("some"), lit("folders")]),
	count: num(),
	detail: str(),
});
export type StatProblem = Static<typeof StatProblem>;

/** What Pi Roam's sessions used; `checkedAt` 0: not read yet. */
export const SessionStats = obj({
	checkedAt: EpochMs,
	/** The server's day when it was read: the calendar's last. */
	today: str(),
	ranges: arr(StatRange),
	days: arr(StatDay),
	problems: arr(StatProblem),
});
export type SessionStats = Static<typeof SessionStats>;

/** Which subscription to read again (none: every one), unless its figures are younger than `maxAge` milliseconds. */
export const RefreshSubscriptions = obj({ source: opt(str()), maxAge: opt(num()) });
export type RefreshSubscriptions = Static<typeof RefreshSubscriptions>;

/** Reads the sessions again, unless their stats are younger than `maxAge` milliseconds. */
export const RefreshSessions = obj({ maxAge: opt(num()) });
export type RefreshSessions = Static<typeof RefreshSessions>;

/** A limit as people know it. Not its window's id: a source may count its windows, and the count moves. */
export const LimitChoice = obj({
	kind: lit("limit"),
	/** The source's id: "claude-code". */
	source: str({ min: 1, max: 200 }),
	/** The window's name and period: "Claude", "7d". */
	name: str({ min: 1, max: 200 }),
	period: str({ min: 1, max: 200 }),
});
export type LimitChoice = Static<typeof LimitChoice>;

/** Which limit the sidebar shows: always the same one, or whichever is used the most. */
export const SidebarLimit = union([LimitChoice, obj({ kind: lit("mostUsed") })]);
export type SidebarLimit = Static<typeof SidebarLimit>;

/** Until someone chooses: Claude's week over all models. */
export const DEFAULT_SIDEBAR_LIMIT: SidebarLimit = {
	kind: "limit",
	source: "claude-code",
	name: "Claude",
	period: "7d",
};

/** The one Usage thing. The sessions' stats name folders, so only admins get them. */
export const UsageOverviewKind = usagePlugin.thing("overview", {
	version: 1,
	state: {
		snapshot: UsageSnapshot,
		sessions: SessionStats,
		/** One for the Pi: everybody's sidebar shows the same limit. It may name one that isn't reported now. */
		sidebarLimit: SidebarLimit,
	},
	methods: {
		usage: method(obj({}), UsageSnapshot),
		refresh: method(RefreshSubscriptions, nul()),
		refreshSessions: method(RefreshSessions, nul()),
		setSidebarLimit: method(obj({ limit: SidebarLimit }), nul()),
	},
	ticks: {
		view: {
			label: messages.message("tickView"),
			for: "people",
			gives: ["snapshot", "sidebarLimit"],
			atLeast: participant,
		},
		manage: {
			label: messages.message("tickManage"),
			for: "people",
			gives: ["view", "refresh", "setSidebarLimit"],
			atLeast: editor,
		},
		stats: {
			label: messages.message("tickStats"),
			for: "people",
			gives: ["manage", "sessions", "refreshSessions"],
			atLeast: admin,
		},
		read: { label: messages.message("tickUsage"), for: "agents", gives: ["usage", "refresh"], atLeast: participant },
	},
	seed: { name: "Usage", input: {} },
});

/** The Usage thing's id. */
export type UsageOverviewId = IdOf<typeof UsageOverviewKind>;
