// The Provider stats thing (`michalvavra.provider-stats.overview`): one in the Pi, seeded at Global. `snapshot` is what
// the subscription sources report; `sessions` is what Pi Roam's own sessions used, for admins (it names folders).

import {
	arr,
	type Context,
	EpochMs,
	type IdOf,
	lit,
	num,
	obj,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ProviderStatsKindV2 } from "./contract-history.ts";

/** A quota window of a subscription: 5 hours or a week of usage, as it stands. */
export const UsageWindow = obj({
	id: str(),
	/** The model or models it covers: "Claude", "Fable", "Gemini". */
	name: str(),
	/** Its length: "5h", "7d". */
	period: str(),
	usedPercent: num({ min: 0, max: 100 }),
	/** When it resets, in epoch milliseconds. */
	resetsAt: opt(EpochMs),
	/** How long the window is, in milliseconds, to show pace (elapsed time against used). */
	windowMs: opt(num()),
});
export type UsageWindow = Static<typeof UsageWindow>;

/** A prepaid balance left, as Radius has. */
export const UsageCredit = obj({ remaining: num(), currency: str() });
export type UsageCredit = Static<typeof UsageCredit>;

/** One source's account: the plan, its windows, its credit, or what went wrong reading it. */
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
	/** When the figures were read, in epoch milliseconds; 0: never. */
	checkedAt: EpochMs,
});
export type UsageReport = Static<typeof UsageReport>;

/** Every source's reading. */
export const UsageSnapshot = obj({ reports: arr(UsageReport), checkedAt: EpochMs });
export type UsageSnapshot = Static<typeof UsageSnapshot>;

/** What reading a subscription gives. */
export type SubscriptionReading = Pick<UsageReport, "plan" | "account" | "credit" | "note"> & {
	readonly windows: UsageReport["windows"];
};

/** One subscription: everything the page needs to show it and its models' use. README, "Add a subscription". */
export type SubscriptionSource = {
	/** The provider id its models answer under in sessions ("claude-code"): it joins the limits to the graphs. */
	readonly id: string;
	readonly title: string;
	/** An `https:` page where a person manages it. */
	readonly manageUrl?: string;
	/** `"subscription"`: a flat plan, its answers cost nothing more; `"usage"`: each answer is paid for. */
	readonly billing: "subscription" | "usage";
	/** Reads it now, or throws an error in words a person can act on. */
	readonly read: (ctx: Context) => Promise<SubscriptionReading>;
};

/**
 * What some answers used. In dollars: `paid`, for providers billed by use, and `covered`, what the answers a
 * subscription covers would cost at API prices. `unpriced`: answers without a known price, in neither.
 */
const Used = {
	sessions: num(),
	answers: num(),
	tokens: num(),
	cached: num(),
	paid: num(),
	covered: num(),
	unpriced: num(),
};

/** One line of a breakdown: `key` is a provider, a model, a folder (`""`: none), a weekday ("0" Monday) or a day part. */
export const StatRow = obj({ key: str(), ...Used });
export type StatRow = Static<typeof StatRow>;

/** A provider with its models, or a model with the providers it was used through. */
export const StatGroup = obj({ key: str(), ...Used, parts: arr(StatRow) });
export type StatGroup = Static<typeof StatGroup>;

/** One day with answers, as "2026-12-29" in the server's time zone, with its most used provider and model. */
export const StatDay = obj({ day: str(), provider: str(), model: str(), ...Used });
export type StatDay = Static<typeof StatDay>;

/** The last `days` days, whole and broken down. */
export const StatRange = obj({
	days: num(),
	total: obj(Used),
	providers: arr(StatGroup),
	models: arr(StatGroup),
	folders: arr(StatRow),
	weekdays: arr(StatRow),
	times: arr(StatRow),
});
export type StatRange = Static<typeof StatRange>;

/** What could not be read: every session (`all`), some of them, or only their folders. `detail` is for whoever fixes it. */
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

/** Version 3: what was paid apart from what a subscription covers. */
const ProviderStatsKindV3 = ProviderStatsKindV2.evolve((e) => e.state("sessions", SessionStats));

/**
 * The seeded thing. Version 4: a refresh may name how old, in milliseconds, figures may be (`maxAge`): younger ones
 * stand, so a page asks as often as it likes. Left out, it always reads again.
 */
export const ProviderStatsKind = ProviderStatsKindV3.evolve((e) =>
	e
		.args("refresh", obj({ source: opt(str()), maxAge: opt(num()) }))
		.args("refreshSessions", obj({ maxAge: opt(num()) })),
);

/** The seeded thing's id. */
export type ProviderStatsId = IdOf<typeof ProviderStatsKind>;
