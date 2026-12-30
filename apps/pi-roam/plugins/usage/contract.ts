// The Usage thing (`michalvavra.usage.overview`, one per Pi, seeded at Global) and the shapes it serves: `snapshot` is
// what the subscription sources report, `sessions` what Pi Roam's own sessions used. Data only, so any host may load it.

import {
	admin,
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	KindName,
	lit,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { usagePlugin } from "./plugin.ts";

/** How old figures may be before whoever looks at them has new ones read. */
export const FRESH_FIGURES_MS = 5 * 60 * 1000;

const WINDOW_V1 = {
	id: str(),
	/** The model or models it covers: "Claude", "Gemini". */
	name: str(),
	/** Its length: "5h", "7d". */
	period: str(),
	usedPercent: num({ min: 0, max: 100 }),
	resetsAt: opt(EpochMs),
	/** Its length in milliseconds, to compare the time passed with what is used. */
	windowMs: opt(num()),
};

/** A quota window of a subscription, 5 hours or a week of usage, as it stands. */
export const UsageWindow = obj({
	...WINDOW_V1,
	/** The `key` of the limit group it belongs to; left out: `DEFAULT_LIMIT_GROUP`. One no group has covers no model. */
	group: opt(str()),
	/** The models of its group it counts, as `LimitGroup`'s `modelPrefixes`; left out: all of them. */
	modelPrefixes: opt(arr(str())),
});
export type UsageWindow = Static<typeof UsageWindow>;

/** A prepaid balance left, in its currency's major unit. */
export const UsageCredit = obj({ remaining: num(), currency: str() });
export type UsageCredit = Static<typeof UsageCredit>;

/** `"subscription"`: a flat plan, its answers cost nothing more; `"usage"`: each answer is paid for. */
export const BillingKind = oneOf("subscription", "usage");
export type BillingKind = Static<typeof BillingKind>;

/** The key of the one limit group of a source that declares none. */
export const DEFAULT_LIMIT_GROUP = "default";

/** Models that use up the same limits, or the same credit: one row of the model preferences. */
export const LimitGroup = obj({
	/** Its key within the source. Stored in the preferences: it never changes. */
	key: str(),
	/** What tells it from the source's other groups: "Gemini". Left out: the source's title says it all. */
	label: opt(str()),
	/** The beginnings of its models' ids, in whole parts: `claude` is `claude-opus-5`, not `claudette`. Left out: all. */
	modelPrefixes: opt(arr(str())),
	/** The periods it always has a limit for, as `UsageWindow`'s: one that isn't reported is said to be unknown. */
	periods: opt(arr(str())),
});
export type LimitGroup = Static<typeof LimitGroup>;

/** Resets a person may use by hand, each bringing back a used up limit. Left out of a report: it doesn't say. */
export const LimitResets = obj({
	available: int({ min: 0 }),
	/** When the soonest of them expires. */
	expiresAt: opt(EpochMs),
	/** The periods of the limits they bring back, as `UsageWindow`'s; left out: not known. */
	periods: opt(arr(str())),
});
export type LimitResets = Static<typeof LimitResets>;

const REPORT_V1 = {
	/** The source's id: also the provider Pi Roam's sessions name in their answers. */
	id: str(),
	title: str(),
	/** The page where a person manages the subscription. */
	manageUrl: opt(str()),
	plan: opt(str()),
	account: opt(str()),
	credit: opt(UsageCredit),
	note: opt(str()),
	/** Why the newest read failed; the figures beside it are then the last good ones. */
	error: opt(str()),
	/** When the figures were read; 0: never. */
	checkedAt: EpochMs,
};

const KEPT_V2 = {
	...REPORT_V1,
	windows: arr(UsageWindow),
	/** Its windows say which models they count. Those that versions before 1.1.0 kept don't: they are only shown. */
	covered: opt(bool()),
};

/** What a source declares of its models. */
const DECLARED = {
	billing: BillingKind,
	/** The kind of the model provider it is about; left out: Pi Roam's own provider of the report's id. */
	providerKind: opt(KindName),
	/** None: it has no chat models, so nothing to prefer. */
	limitGroups: arr(LimitGroup),
};

/** One subscription's last reading, as it is kept in the cache folder: without what its source declares. */
export const KeptReport = obj({ ...KEPT_V2, limitResets: opt(LimitResets) });
export type KeptReport = Static<typeof KeptReport>;

/** One subscription: its plan, its windows, its credit, what went wrong reading it, and what its source declares. */
export const UsageReport = obj({ ...KEPT_V2, limitResets: opt(LimitResets), ...DECLARED });
export type UsageReport = Static<typeof UsageReport>;

/** Every subscription's last reading; `checkedAt` is the newest one's. */
export const UsageSnapshot = obj({ reports: arr(UsageReport), checkedAt: EpochMs });
export type UsageSnapshot = Static<typeof UsageSnapshot>;

/** The figures alone: what the agents' `usage` and `refresh` answer. */
export const UsageFigures = obj({
	reports: arr(obj({ ...REPORT_V1, windows: arr(obj(WINDOW_V1)), limitResets: opt(LimitResets) })),
	checkedAt: EpochMs,
});
export type UsageFigures = Static<typeof UsageFigures>;

/** The snapshot as version 2 had it, before resets. */
const UsageSnapshotV2 = obj({ reports: arr(obj({ ...KEPT_V2, ...DECLARED })), checkedAt: EpochMs });
export type UsageSnapshotV2 = Static<typeof UsageSnapshotV2>;

/** The figures alone, as version 1 had them. */
export const UsageSnapshotV1 = obj({
	reports: arr(obj({ ...REPORT_V1, windows: arr(obj(WINDOW_V1)) })),
	checkedAt: EpochMs,
});
export type UsageSnapshotV1 = Static<typeof UsageSnapshotV1>;

/** What reading a subscription gives. */
export type SubscriptionReading = Pick<UsageReport, "plan" | "account" | "credit" | "note" | "windows" | "limitResets">;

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

/** What agents may do with a limit group's models: use them, in the person's order; ask first; leave them alone. */
export const PreferenceTier = oneOf("use", "ask", "avoid");
export type PreferenceTier = Static<typeof PreferenceTier>;

/** A limit group in the preferences: its source's id and its key there. */
const RULE_KEY = { source: str(), group: str() };

/** The person's choice for one limit group. */
export const PreferenceRule = obj({
	...RULE_KEY,
	/** Its name when it was last saved, for as long as its source is gone. */
	name: str(),
	tier: PreferenceTier,
	/** Only the families and models named here; they stay while it is off. */
	onlySelected: bool(),
	/** Families by key (`modelFamilyOf`): their models of tomorrow too. */
	families: arr(str()),
	/** Models by id. */
	models: arr(str()),
});
export type PreferenceRule = Static<typeof PreferenceRule>;

/** Which models agents are to use, one for the Pi. A tier's order is its rules' order in the list. */
export const ModelPreferences = obj({ enabled: bool(), rules: arr(PreferenceRule) });
export type ModelPreferences = Static<typeof ModelPreferences>;

/** Until someone turns them on. */
export const DEFAULT_MODEL_PREFERENCES: ModelPreferences = { enabled: false, rules: [] };

const SentText = str({ min: 1, max: 200 });
const SENT_KEY = { source: SentText, group: SentText };

/** One change of the preferences. Each says only what it changes, so two people's changes at once both count. */
export const PreferenceEdit = union([
	obj({ kind: lit("enable"), on: bool() }),
	/** To before the rule `before`, or to the tier's end (`null`, or `before` is no longer in the tier). */
	obj({ kind: lit("move"), ...SENT_KEY, tier: PreferenceTier, before: union([obj(SENT_KEY), nul()]) }),
	obj({ kind: lit("onlySelected"), ...SENT_KEY, on: bool() }),
	obj({ kind: lit("family"), ...SENT_KEY, family: SentText, on: bool() }),
	obj({ kind: lit("model"), ...SENT_KEY, model: SentText, on: bool() }),
]);
export type PreferenceEdit = Static<typeof PreferenceEdit>;

/** The kind as it first shipped: open pages and workers may still hold it, so it never changes. */
export const UsageOverviewKindV1 = usagePlugin.thing("overview", {
	version: 1,
	state: {
		snapshot: UsageSnapshotV1,
		sessions: SessionStats,
		/** One for the Pi: everybody's sidebar shows the same limit. It may name one that isn't reported now. */
		sidebarLimit: SidebarLimit,
	},
	methods: {
		usage: method(obj({}), UsageSnapshotV1),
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

/**
 * Version 2 adds the model preferences: whoever sees the subscriptions reads them, and only admins change them, as they
 * let agents spend money. Like version 1 it never changes.
 */
export const UsageOverviewKindV2 = UsageOverviewKindV1.evolve(
	(e) =>
		e
			.state("snapshot", UsageSnapshotV2)
			.addState("modelPreferences", ModelPreferences)
			.addMethod("editModelPreferences", obj({ edit: PreferenceEdit }), nul())
			.changeTick("view", { gives: ["snapshot", "sidebarLimit", "modelPreferences"] })
			.changeTick("read", { gives: ["usage", "refresh", "snapshot", "modelPreferences"] })
			.addTick("preferences", {
				label: messages.message("tickPreferences"),
				gives: ["view", "editModelPreferences"],
			}),
	{ for: { preferences: "people" }, atLeast: { preferences: admin } },
);

/**
 * The one Usage thing. The sessions' stats name folders, so only admins get them. Version 3 adds the limit resets.
 */
export const UsageOverviewKind = UsageOverviewKindV2.evolve((e) =>
	e.state("snapshot", UsageSnapshot).result("usage", UsageFigures),
);

/** The Usage thing's id. */
export type UsageOverviewId = IdOf<typeof UsageOverviewKind>;
