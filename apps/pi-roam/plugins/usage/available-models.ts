// What agents are told about which models to use: the person's preferences joined with the session's model providers and
// the live usage. Pure, so that every rule of it is tested without a session.

import { arr, EpochMs, type KindName, num, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	BillingKind,
	FRESH_FIGURES_MS,
	LimitResets,
	type ModelPreferences,
	type PreferenceTier,
	UsageCredit,
	type UsageReport,
} from "./contract.ts";
import {
	hasUncoveredWindows,
	isGroupModel,
	isReportProvider,
	limitGroupName,
	LOW_PERCENT,
	type LimitStanding,
	limitStanding,
} from "./limit-groups.ts";
import { canResetLimit, usableLimitResets } from "./limit-resets.ts";
import { isSelectedModel } from "./model-preferences.ts";
import { matchesModelQuery } from "./model-search.ts";
import { formatCredit } from "./usage-format.ts";

/** How many models of one limit group are listed, so that a long catalog doesn't push out the groups after it. */
const GROUP_MODELS_MAX = 15;
/** The same for a search, which is narrow already. */
const GROUP_MATCHES_MAX = 50;

const OUTSIDE_NOTE =
	"The query matches models that exist but are outside the person's preferences: ask before using one the person didn't name.";

const FIGURES = {
	/** What is left of the tightest limit that counts the model, in percent. */
	percentLeft: opt(num()),
	/** That limit: "Claude, 7d". */
	limitingWindow: opt(str()),
	resetsAt: opt(EpochMs),
	/** Prepaid credit left, for models paid for by use. */
	credit: opt(UsageCredit),
	/** When the figures were read; 0: never. */
	checkedAt: EpochMs,
	reason: str(),
};

/** What tells a model apart: `provider` and `model` as a session's and a subagent's model take them. */
const MODEL = { provider: ProviderId, providerName: str(), model: ModelId, name: str() };

/** A model agents may take. */
export const AvailableModel = obj({
	...MODEL,
	/** Whose limits it uses up: "Antigravity Gemini". */
	limitGroup: str(),
	billing: BillingKind,
	state: oneOf("ok", "low", "unknown"),
	...FIGURES,
	/** Dollars per million tokens, for models paid for by use. */
	cost: opt(obj({ input: num(), output: num() })),
});
export type AvailableModel = Static<typeof AvailableModel>;

/** Preferred models that can't be used now, for one reason. */
export const SkippedModels = obj({
	limitGroup: str(),
	billing: BillingKind,
	state: oneOf("exhausted", "signedOut"),
	/** How many; 0 while a signed out provider lists none. */
	count: num(),
	/** Which ones, where others of the limit group can be used. */
	models: opt(arr(ModelId)),
	...FIGURES,
});
export type SkippedModels = Static<typeof SkippedModels>;

/** What `available-models` answers. */
export const AvailableModels = obj({
	/** Best first. */
	recommended: arr(AvailableModel),
	askFirst: arr(AvailableModel),
	skipped: arr(SkippedModels),
	/** Under how much left, in percent, `state` is `low`. */
	lowBelowPercent: num(),
	/** Resets of a used up limit that only the person can use, by subscription. */
	limitResets: opt(arr(obj({ subscription: str(), resets: LimitResets }))),
	/** How many more models a limit group has than are listed. */
	omitted: opt(arr(obj({ limitGroup: str(), count: num() }))),
	/** Models the query found only outside the preferences. */
	outsidePreferences: opt(arr(obj({ ...MODEL, limitGroup: str(), why: oneOf("avoided", "notSelected") }))),
	/** Model providers the preferences know nothing of: their usage isn't reported. `models`: how many match. */
	otherProviders: opt(arr(obj({ provider: ProviderId, name: str(), models: num() }))),
	note: opt(str()),
});
export type AvailableModels = Static<typeof AvailableModels>;

/** A model provider the session's agents may use, with its models. */
export type SessionProvider = {
	readonly provider: ProviderId;
	readonly kind: KindName;
	/** Its thing's name, which tells two sign-ins of one provider apart. */
	readonly name: string;
	/** How far above the session it is: the nearest sign-in comes first. */
	readonly depth: number;
	readonly signedIn: boolean;
	readonly models: readonly {
		readonly model: ModelId;
		readonly name: string;
		readonly cost: { readonly input: number; readonly output: number };
	}[];
};

/** What the answer is made of. */
export type AvailableModelsInput = {
	readonly preferences: ModelPreferences;
	readonly reports: readonly UsageReport[];
	readonly providers: readonly SessionProvider[];
	readonly query?: string | undefined;
	/** The time, in epoch milliseconds. */
	readonly now: number;
};

/** One model a provider offers under a report, and where the preferences and the limits put it. */
export type PlacedModel = {
	readonly report: UsageReport;
	readonly provider: SessionProvider;
	readonly model: SessionProvider["models"][number];
	/** Whose limits it uses up, in words, and by the group's key; no key: no limit group has it. */
	readonly limitGroup: string;
	readonly group?: string;
	readonly tier: PreferenceTier;
	readonly selected: boolean;
	readonly standing: LimitStanding;
	/** Why it stands so. */
	readonly reason: string;
};

/** `providers` with only the models `query` finds, by the provider's name, the model's or its id. */
function matchingProviders({ providers, query }: AvailableModelsInput): readonly SessionProvider[] {
	const matching = providers.map((provider) => ({
		...provider,
		models: provider.models.filter(({ model, name }) => matchesModelQuery(query, [provider.name, name, model])),
	}));
	return matching
		.filter(({ models }) => models.length > 0)
		.toSorted((a, b) => a.depth - b.depth || a.name.localeCompare(b.name) || a.provider.localeCompare(b.provider));
}

/** Every model of `providers` that a report is about, by the person's order. */
function placedModels(
	{ preferences, reports, now }: AvailableModelsInput,
	providers: readonly SessionProvider[],
): readonly PlacedModel[] {
	const offered = (report: UsageReport, takes: (id: string) => boolean) =>
		providers
			.filter(({ kind }) => isReportProvider(report, kind))
			.flatMap((provider) =>
				provider.models.filter(({ model }) => takes(model)).map((model) => ({ report, provider, model })),
			);
	const placed = preferences.rules.flatMap((rule): readonly PlacedModel[] => {
		const report = reports.find(({ id }) => id === rule.source);
		const group = report?.limitGroups.find(({ key }) => key === rule.group);
		if (report === undefined || group === undefined) return [];
		return offered(report, (id) => isGroupModel(group, id)).map((offer) => {
			const standing = limitStanding(report, group, now, offer.model.model);
			return {
				...offer,
				limitGroup: limitGroupName(report, group),
				group: group.key,
				tier: rule.tier,
				selected: isSelectedModel(rule, offer.model.model),
				standing,
				reason: standingReason(standing, report, now),
			};
		});
	});
	for (const report of reports) {
		// Without chat models it has nothing to offer, whatever its provider may list one day.
		if (report.limitGroups.length === 0) continue;
		const tier = ungroupedTier(preferences, report);
		const ungrouped = offered(report, (id) => !report.limitGroups.some((group) => isGroupModel(group, id))).map(
			(offer): PlacedModel => ({
				...offer,
				limitGroup: report.title,
				tier,
				selected: true,
				standing: { state: "unknown", missing: [] },
				reason: "No limit is known to count it",
			}),
		);
		// Used after its source's others; asked for after everything the person put there.
		const last = tier === "use" ? placed.findLastIndex((other) => other.report === report) : -1;
		placed.splice(last < 0 ? placed.length : last + 1, 0, ...ungrouped);
	}
	return placed;
}

/**
 * The tier of a model no limit group has: nobody chose it by name, so agents use it only where everything of its source
 * is theirs to use.
 */
function ungroupedTier({ rules }: ModelPreferences, { id, limitGroups }: UsageReport): PreferenceTier {
	const own = rules.filter(({ source, group }) => source === id && limitGroups.some(({ key }) => key === group));
	// A limit group without a rule, or none at all, is nobody's choice.
	const isAllPlaced = own.length > 0 && own.length === limitGroups.length;
	return isAllPlaced && own.every(({ tier, onlySelected }) => tier === "use" && !onlySelected) ? "use" : "ask";
}

/** Why a model stands where it does, in words. */
function standingReason({ missing, ...standing }: LimitStanding, report: UsageReport, now: number): string {
	const gaps = missing.map(({ name, period }) => `${name}, ${period}`).join("; ");
	const parts = [
		whatIsLeft(standing),
		resetsNote(standing, report, now),
		gaps === "" ? "" : `No current figure for ${gaps}`,
		stalenessNote(report, now),
	];
	return parts.filter((part) => part !== "").join(". ");
}

/** That the person could bring a used up limit back; `""`: they have no reset for it, or it isn't used up. */
function resetsNote({ state, window }: Omit<LimitStanding, "missing">, report: UsageReport, now: number): string {
	const resets = usableLimitResets(report, now);
	if (state !== "exhausted" || window === undefined || resets === undefined || !canResetLimit(resets, window))
		return "";
	const { available, expiresAt } = resets;
	const expires = expiresAt === undefined ? "" : `, ${available === 1 ? "expires" : "the first expires"} `;
	const day = expiresAt === undefined ? "" : new Date(expiresAt).toISOString().slice(0, 10);
	const count = `${available} limit reset${available === 1 ? "" : "s"} available${expires}${day}`;
	return `${count}: only the person can use one, so tell them`;
}

function whatIsLeft({ state, percentLeft, window, credit }: Omit<LimitStanding, "missing">): string {
	if (credit !== undefined)
		return state === "exhausted" ? "No prepaid credit left" : `${formatCredit(credit, "en")} of prepaid credit left`;
	if (window === undefined) return "What is left of its limits is unknown";
	const limit = `${window.name}, ${window.period}`;
	if (state === "exhausted") return `Nothing left of ${limit}`;
	if (state === "low") return `Only ${percentLeft}% left of ${limit}, so it comes after the others until that resets`;
	return `${percentLeft}% left of ${limit}`;
}

/** What is wrong with how old `report`'s figures are; `""`: nothing. */
function stalenessNote(report: UsageReport, now: number): string {
	const { error, checkedAt } = report;
	if (hasUncoveredWindows(report) && error === undefined)
		return "The last figures don't say which models they count, and new ones didn't come in time";
	const old = checkedAt > 0 ? "these are the last ones read" : "none were ever read";
	if (error !== undefined) return `New figures couldn't be read (${error}): ${old}`;
	return now - checkedAt >= FRESH_FIGURES_MS ? `New figures didn't come in time: ${old}` : "";
}

/** What the figures say, as an answer's fields. */
function figuresOf({ report: { checkedAt }, standing: { percentLeft, window, credit }, reason }: PlacedModel) {
	return {
		...(percentLeft === undefined ? {} : { percentLeft }),
		...(window === undefined ? {} : { limitingWindow: `${window.name}, ${window.period}` }),
		...(window?.resetsAt === undefined ? {} : { resetsAt: window.resetsAt }),
		...(credit === undefined ? {} : { credit }),
		checkedAt,
		reason,
	};
}

/** Whether the person lets agents use `placed`'s model, at least when they ask. */
function isPreferred({ tier, selected }: PlacedModel): boolean {
	return tier !== "avoid" && selected;
}

/** What names `placed`'s model. */
function modelOf({ provider, model, limitGroup }: PlacedModel) {
	return {
		provider: provider.provider,
		providerName: provider.name,
		model: model.model,
		name: model.name,
		limitGroup,
	};
}

/** The entry of a model that can be used; `isShared`: its provider is signed in more than once. */
function availableModel(placed: PlacedModel, state: AvailableModel["state"], isShared: boolean): AvailableModel {
	const { billing } = placed.report;
	const { input, output } = placed.model.cost;
	const figures = figuresOf(placed);
	return {
		...modelOf(placed),
		billing,
		state,
		...figures,
		reason: isShared
			? `${figures.reason}. The figures are of one sign-in of this provider, perhaps not of this one`
			: figures.reason,
		// A model without a known price has 0 for both.
		...(billing === "usage" && input + output > 0 ? { cost: { input, output } } : {}),
	};
}

/** What a signed out `provider`'s entry says beside its limit group. */
function signedOut({ checkedAt }: UsageReport, { name }: SessionProvider) {
	return { state: "signedOut", checkedAt, reason: `${name} needs a person to sign in again` } as const;
}

/**
 * The entries of the signed out providers that list no models, as Claude Code and Antigravity do, one for each limit
 * group agents may use. Also for a search: nobody can tell whether it would find something there.
 */
function signedOutGroups({ preferences, reports, providers }: AvailableModelsInput): readonly SkippedModels[] {
	return preferences.rules.flatMap(({ source, group: key, tier, onlySelected, families, models }) => {
		const report = reports.find(({ id }) => id === source);
		const group = report?.limitGroups.find((other) => other.key === key);
		const isNothingSelected = onlySelected && families.length + models.length === 0;
		if (report === undefined || group === undefined || tier === "avoid" || isNothingSelected) return [];
		return providers
			.filter((each) => isReportProvider(report, each.kind) && !each.signedIn && each.models.length === 0)
			.map((each) => ({
				limitGroup: limitGroupName(report, group),
				billing: report.billing,
				...signedOut(report, each),
				count: 0,
			}));
	});
}

/** The entry of the preferred model `placed` when it can't be used now. */
function skippedModel(placed: PlacedModel): Omit<SkippedModels, "count" | "models"> | undefined {
	const { report, provider, limitGroup, standing } = placed;
	const said = { limitGroup, billing: report.billing };
	if (!provider.signedIn) return { ...said, ...signedOut(report, provider) };
	return standing.state === "exhausted" ? { ...said, state: "exhausted", ...figuresOf(placed) } : undefined;
}

/** `models` with the low ones last. */
function lowModelsLast(models: readonly AvailableModel[]): readonly AvailableModel[] {
	return [...models.filter(({ state }) => state !== "low"), ...models.filter(({ state }) => state === "low")];
}

/** The parts of `items` that `keyOf` tells apart, each and all in the order they come. */
function groupedBy<T>(items: readonly T[], keyOf: (item: T) => string): readonly (readonly [T, ...T[]])[] {
	// `Map.groupBy` makes no empty group.
	return [...Map.groupBy(items, keyOf).values()] as [T, ...T[]][];
}

/** The models to offer by the person's preferences and what is left; the saved order itself never changes. */
export function availableModels(input: AvailableModelsInput): AvailableModels {
	const { reports, query, now } = input;
	const isSearch = (query ?? "").trim() !== "";
	const providers = matchingProviders(input);
	const placed = placedModels(input, providers);
	const preferred = placed.filter(isPreferred);
	const outside = placed.filter((each) => !isPreferred(each));

	const omitted: NonNullable<AvailableModels["omitted"]> = [];
	const listed = (tier: PreferenceTier): AvailableModel[] => {
		const usable = preferred.flatMap((each) => {
			const { state } = each.standing;
			if (each.tier !== tier || state === "exhausted" || !each.provider.signedIn) return [];
			// Also where the query finds the models of one sign-in alone.
			const isShared = input.providers.filter(({ kind }) => isReportProvider(each.report, kind)).length > 1;
			return [availableModel(each, state, isShared)];
		});
		const fitting = groupedBy(usable, ({ limitGroup }) => limitGroup).flatMap((group) => {
			const fits = lowModelsLast(group).slice(0, isSearch ? GROUP_MATCHES_MAX : GROUP_MODELS_MAX);
			const count = group.length - fits.length;
			if (count > 0) omitted.push({ limitGroup: group[0].limitGroup, count });
			return fits;
		});
		return [...lowModelsLast(fitting)];
	};
	const recommended = listed("use");
	const askFirst = listed("ask");

	const unusable = preferred.flatMap((each) => {
		const entry = skippedModel(each);
		return entry === undefined ? [] : [{ entry, model: each.model.model }];
	});
	const idsOf = (each: readonly PlacedModel[]) => new Set(each.map(({ model }) => model.model));
	const skippedModels = groupedBy(unusable, ({ entry }) => JSON.stringify(entry)).map((same): SkippedModels => {
		const [{ entry }] = same;
		// Two sign-ins of one provider have the same models: each counts once.
		const models = [...new Set(same.map(({ model }) => model))];
		const isPart = idsOf(preferred.filter(({ limitGroup }) => limitGroup === entry.limitGroup)).size > models.length;
		return { ...entry, count: models.length, ...(isPart ? { models } : {}) };
	});
	const skipped = [...skippedModels, ...signedOutGroups(input)];

	const isOutside = isSearch && recommended.length + askFirst.length === 0 && outside.length > 0;
	const others = providers.filter(({ kind }) => !reports.some((report) => isReportProvider(report, kind)));
	const limitResets = [...new Set(preferred.map(({ report }) => report))].flatMap((report) => {
		const resets = usableLimitResets(report, now);
		return resets === undefined ? [] : [{ subscription: report.title, resets }];
	});
	const notes = [
		omitted.length > 0 ? "Not every model is listed: pass `query` to find the others." : "",
		isOutside ? OUTSIDE_NOTE : "",
	].filter((note) => note !== "");
	return {
		recommended,
		askFirst,
		skipped,
		lowBelowPercent: LOW_PERCENT,
		...(limitResets.length > 0 ? { limitResets } : {}),
		...(omitted.length > 0 ? { omitted } : {}),
		...(isOutside
			? {
					outsidePreferences: outside
						.slice(0, GROUP_MATCHES_MAX)
						.map((each) => ({ ...modelOf(each), why: each.tier === "avoid" ? "avoided" : "notSelected" })),
				}
			: {}),
		...(others.length > 0
			? { otherProviders: others.map(({ provider, name, models }) => ({ provider, name, models: models.length })) }
			: {}),
		...(notes.length > 0 ? { note: notes.join(" ") } : {}),
	};
}

/** The models agents may use or ask for, whatever is left of them, by the person's order. */
export function preferredModels(input: AvailableModelsInput): readonly PlacedModel[] {
	return placedModels(input, matchingProviders(input)).filter(isPreferred);
}

/** The sources whose figures decide the answer to `input`: those of the models that may be used or asked for. */
export function sourcesInQuestion(input: AvailableModelsInput): readonly string[] {
	return [...new Set(preferredModels(input).map(({ report }) => report.id))];
}
