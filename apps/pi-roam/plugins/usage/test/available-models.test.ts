// What agents are told of the models: the order, what is left, what is skipped and why, and what a query finds. Pure.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type EpochMs, type KindName, NO_TIME } from "@earendil-works/pi-roam/v1";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	type AvailableModel,
	type AvailableModelsInput,
	availableModels,
	preferredModels,
	type SessionProvider,
	sourcesInQuestion,
} from "../available-models.ts";
import {
	DEFAULT_MODEL_PREFERENCES,
	type ModelPreferences,
	type PreferenceEdit,
	type PreferenceTier,
	type UsageReport,
	type UsageWindow,
} from "../contract.ts";
import { editPreferences, withReportedGroups } from "../model-preferences.ts";
import { usageLimit } from "../sources.ts";
import { suggestionRecord } from "../suggestion-record.ts";
import { PAID, PLAN } from "./held-usage.ts";

const NOW = Date.UTC(2026, 11, 30, 12) as EpochMs;
const SOON = (NOW + 3_600_000) as EpochMs;
const LATER = (NOW + 86_400_000) as EpochMs;
const PAST = (NOW - 1) as EpochMs;

// The brands are made here: ids and kinds of this test's own.
const claudeKind = "acme.claude.provider" as KindName;
const agyKind = "acme.agy.provider" as KindName;
const radiusKind = "acme.radius.models" as KindName;

/** A limit used up to `usedPercent`, which resets at `resetsAt`. */
const limit = (name: string, hours: number, usedPercent: number, more: Partial<UsageWindow> = {}): UsageWindow => ({
	...usageLimit(name, hours, usedPercent, new Date(SOON)),
	...more,
});
const FABLE_ONLY = { modelPrefixes: ["claude-fable"] };

const CLAUDE: UsageReport = {
	id: "claude-code",
	title: "Claude Code",
	...PLAN,
	providerKind: claudeKind,
	limitGroups: [{ key: "default", periods: ["5h", "7d"] }],
	windows: [limit("Claude", 5, 20), limit("Claude", 168, 40), limit("Fable", 168, 50, FABLE_ONLY)],
	checkedAt: NOW,
};
const AGY: UsageReport = {
	id: "antigravity",
	title: "Antigravity",
	...PLAN,
	providerKind: agyKind,
	limitGroups: [
		{ key: "gemini", label: "Gemini", modelPrefixes: ["gemini"] },
		{ key: "claude-gpt", label: "Claude & GPT", modelPrefixes: ["claude", "gpt"] },
	],
	windows: [limit("Gemini", 5, 10, { group: "gemini" }), limit("Claude & GPT", 5, 30, { group: "claude-gpt" })],
	checkedAt: NOW,
};
const RADIUS: UsageReport = {
	id: "radius",
	title: "Radius",
	...PAID,
	providerKind: radiusKind,
	windows: [],
	credit: { remaining: 28.45, currency: "USD" },
	checkedAt: NOW,
};
const REPORTS: readonly UsageReport[] = [RADIUS, CLAUDE, AGY];

/** A provider thing of `kind` offering the models `ids`, nearest at `depth` 0. */
const provider = (
	kind: KindName,
	name: string,
	ids: readonly string[],
	more: Partial<SessionProvider> = {},
): SessionProvider => ({
	provider: `id of ${name}` as ProviderId,
	kind,
	name,
	depth: 1,
	signedIn: true,
	models: ids.map((id) => ({ model: id as ModelId, name: id, cost: { input: 2, output: 10 } })),
	...more,
});
const PROVIDERS = [
	provider(radiusKind, "Radius", ["claude-opus-5-5", "deepseek-v4", "grok-4.7"]),
	provider(claudeKind, "Claude Code", ["claude-fable-5-1", "claude-opus-5-5"]),
	provider(agyKind, "Antigravity", ["claude-opus-5-5", "gemini-helium"]),
];

/** The preferences for `reports` after `edits`. */
const preferring = (edits: readonly PreferenceEdit[] = [], reports = REPORTS): ModelPreferences =>
	edits.reduce(editPreferences, withReportedGroups({ ...DEFAULT_MODEL_PREFERENCES, enabled: true }, reports));
const move = (source: string, tier: PreferenceTier, group = "default"): PreferenceEdit => ({
	kind: "move",
	source,
	group,
	tier,
	before: null,
});
const only = (source: string, ...families: readonly string[]): readonly PreferenceEdit[] => [
	{ kind: "onlySelected", source, group: "default", on: true },
	...families.map((family) => ({ kind: "family", source, group: "default", family, on: true }) as const),
];

const ask = (input: Partial<AvailableModelsInput> = {}) => {
	const reports = input.reports ?? REPORTS;
	return availableModels({ preferences: preferring([], reports), providers: PROVIDERS, now: NOW, ...input, reports });
};
/** An answer without a model: what low means is always said. */
const NOTHING = { recommended: [], askFirst: [], skipped: [], lowBelowPercent: 15 };
/** `REPORTS` with `report` in place of the one of its id. */
const withReport = (report: UsageReport) => REPORTS.map((other) => (other.id === report.id ? report : other));
const names = (models: readonly AvailableModel[]) => models.map(({ limitGroup, model }) => `${limitGroup}: ${model}`);

describe("the suggested models", () => {
	it("come in the person's order, those paid for by use to ask for", () => {
		const { recommended, askFirst, skipped } = ask();
		assert.deepEqual(names(recommended), [
			"Claude Code: claude-fable-5-1",
			"Claude Code: claude-opus-5-5",
			"Antigravity Gemini: gemini-helium",
			"Antigravity Claude & GPT: claude-opus-5-5",
		]);
		assert.deepEqual(names(askFirst), ["Radius: claude-opus-5-5", "Radius: deepseek-v4", "Radius: grok-4.7"]);
		assert.deepEqual(skipped, []);
		const moved = ask({
			preferences: preferring([move("claude-code", "use"), move("antigravity", "avoid", "gemini")]),
		});
		assert.deepEqual(names(moved.recommended), [
			"Antigravity Claude & GPT: claude-opus-5-5",
			"Claude Code: claude-fable-5-1",
			"Claude Code: claude-opus-5-5",
		]);
	});

	it("say whose they are, how they are paid for and what is left of the tightest limit that counts them", () => {
		const { recommended, askFirst } = ask();
		assert.deepEqual(recommended[0], {
			provider: "id of Claude Code",
			providerName: "Claude Code",
			model: "claude-fable-5-1",
			name: "claude-fable-5-1",
			limitGroup: "Claude Code",
			billing: "subscription",
			state: "ok",
			percentLeft: 50,
			limitingWindow: "Fable, 7d",
			resetsAt: SOON,
			checkedAt: NOW,
			reason: "50% left of Fable, 7d",
		});
		assert.deepEqual([recommended[1]?.percentLeft, recommended[1]?.limitingWindow], [60, "Claude, 7d"]);
		const { credit, cost, state, reason } = askFirst[1] ?? {};
		assert.deepEqual(credit, { remaining: 28.45, currency: "USD" });
		assert.deepEqual(cost, { input: 2, output: 10 });
		assert.deepEqual([state, reason], ["ok", "$28.45 of prepaid credit left"]);
	});

	it("come after the others while little is left, which leaves the saved order alone", () => {
		const windows = [limit("Claude", 5, 20), limit("Fable", 168, 86, FABLE_ONLY)];
		const preferences = preferring();
		const before = structuredClone(preferences);
		const { recommended } = ask({ preferences, reports: withReport({ ...CLAUDE, windows }) });
		assert.deepEqual(names(recommended), [
			"Claude Code: claude-opus-5-5",
			"Antigravity Gemini: gemini-helium",
			"Antigravity Claude & GPT: claude-opus-5-5",
			"Claude Code: claude-fable-5-1",
		]);
		assert.equal(recommended[3]?.state, "low");
		assert.deepEqual(preferences, before);
		const atLimit = withReport({ ...CLAUDE, windows: [limit("Claude", 5, 85)] });
		assert.equal(ask({ reports: atLimit }).recommended[0]?.state, "ok", "15% is not under 15%");
	});

	it("are listed up to a number for each limit group, so none hides the next", () => {
		const many = provider(
			claudeKind,
			"Claude Code",
			Array.from({ length: 40 }, (_, at) => `claude-opus-${at}`),
		);
		const providers = [many, ...PROVIDERS.filter(({ kind }) => kind !== claudeKind)];
		const all = ask({ providers });
		assert.deepEqual(all.omitted, [{ limitGroup: "Claude Code", count: 25 }]);
		assert.match(all.note ?? "", /pass `query`/);
		assert.ok(names(all.recommended).includes("Antigravity Gemini: gemini-helium"));
		assert.equal(ask({ providers, query: "opus" }).omitted, undefined);
	});
});

describe("models that can't be used now", () => {
	it("are told once for a whole limit group, with the reset one waits for", () => {
		const windows = [limit("Claude", 5, 100), limit("Claude", 168, 100, { resetsAt: LATER })];
		const { recommended, skipped } = ask({ reports: withReport({ ...CLAUDE, windows }) });
		assert.ok(names(recommended).every((name) => !name.startsWith("Claude Code")));
		assert.deepEqual(skipped, [
			{
				limitGroup: "Claude Code",
				billing: "subscription",
				state: "exhausted",
				percentLeft: 0,
				limitingWindow: "Claude, 7d",
				resetsAt: LATER,
				checkedAt: NOW,
				reason: "Nothing left of Claude, 7d",
				count: 2,
			},
		]);
	});

	it("are named where the limit group's others can be used", () => {
		const windows = [limit("Claude", 5, 20), limit("Claude", 168, 20), limit("Fable", 168, 100, FABLE_ONLY)];
		const { recommended, skipped } = ask({ reports: withReport({ ...CLAUDE, windows }) });
		assert.equal(recommended[0]?.model, "claude-opus-5-5");
		assert.deepEqual(
			skipped.map(({ count, models }) => [count, models]),
			[[1, ["claude-fable-5-1"]]],
		);
	});

	it("are those without credit, and those whose provider is signed out", () => {
		const reports = withReport({ ...RADIUS, credit: { remaining: 0, currency: "USD" } });
		const providers = PROVIDERS.map((each) => (each.kind === agyKind ? { ...each, signedIn: false } : each));
		const { recommended, askFirst, skipped } = ask({ reports, providers });
		assert.equal(askFirst.length, 0);
		assert.ok(names(recommended).every((name) => name.startsWith("Claude Code")));
		assert.deepEqual(
			skipped.map(({ limitGroup, state, count, reason }) => [limitGroup, state, count, reason]),
			[
				["Radius", "exhausted", 3, "No prepaid credit left"],
				["Antigravity Gemini", "signedOut", 1, "Antigravity needs a person to sign in again"],
				["Antigravity Claude & GPT", "signedOut", 1, "Antigravity needs a person to sign in again"],
			],
		);
	});
});

describe("the record of an answer", () => {
	const recordOf = (input: Partial<AvailableModelsInput> = {}) => {
		const reports = input.reports ?? REPORTS;
		const whole = { preferences: preferring([], reports), providers: PROVIDERS, now: NOW, ...input, reports };
		return suggestionRecord(whole, preferredModels(whole), availableModels(whole));
	};

	it("says of each limit group where it stood, and tells the models apart that stood otherwise", () => {
		const windows = [limit("Claude", 168, 40), limit("Fable", 168, 100, FABLE_ONLY)];
		const claude = { ...CLAUDE, windows, limitResets: { available: 2 } };
		const providers = [
			provider(claudeKind, "Claude Code", ["claude-fable-5-1", "claude-haiku-5", "claude-opus-5-5"]),
			...PROVIDERS.filter(({ kind }) => kind !== claudeKind),
		];
		const preferences = preferring([move("antigravity", "avoid", "gemini")]);
		assert.deepEqual(recordOf({ reports: withReport(claude), providers, preferences, query: " cla " }), {
			v: 1,
			at: NOW,
			query: "cla",
			lowBelowPercent: 15,
			groups: [
				{
					source: "radius",
					group: "default",
					tier: "ask",
					order: 1,
					standing: { state: "ok", credit: { remaining: 28.45, currency: "USD" } },
					models: ["claude-opus-5-5"],
					readAt: NOW,
				},
				{
					source: "claude-code",
					group: "default",
					tier: "use",
					order: 1,
					standing: { state: "ok", left: 60, window: "Claude, 7d", resetsAt: SOON },
					models: ["claude-haiku-5", "claude-opus-5-5"],
					readAt: NOW,
					resets: 2,
					apart: [
						{
							standing: { state: "exhausted", left: 0, window: "Fable, 7d", resetsAt: SOON },
							models: ["claude-fable-5-1"],
						},
					],
				},
				{
					source: "antigravity",
					group: "claude-gpt",
					tier: "use",
					order: 2,
					standing: { state: "ok", left: 70, window: "Claude & GPT, 5h", resetsAt: SOON },
					models: ["claude-opus-5-5"],
					readAt: NOW,
				},
				{ source: "antigravity", group: "gemini", tier: "avoid", order: 1 },
			],
		});
	});

	it("stays small with a long catalog, and says how many of it were only counted", () => {
		const ids = Array.from({ length: 46 }, (_, at) => `some-long-model-name-${at}`);
		const record = recordOf({ providers: [provider(radiusKind, "Radius", ids)] });
		const [radius] = record.groups;
		assert.deepEqual([radius?.models?.length, radius?.unlisted], [46, 31]);
		assert.ok(JSON.stringify(record).length < 2_000, `${JSON.stringify(record).length} characters`);
		assert.doesNotMatch(JSON.stringify(record), /reason|left of/);
	});
});

describe("limit resets the person has", () => {
	const windows = [limit("Claude", 168, 100)];
	const resets = { available: 1, expiresAt: Date.UTC(2027, 0, 4) as EpochMs };
	const reasonOf = (limitResets: UsageReport["limitResets"]) => {
		const { skipped, ...rest } = ask({
			reports: withReport({ ...CLAUDE, windows, ...(limitResets && { limitResets }) }),
		});
		return [skipped[0]?.reason, rest.limitResets];
	};
	const USED_UP = "Nothing left of Claude, 7d";
	const GAP = "No current figure for Claude Code, 5h";

	it("are told with a limit that is used up, and that only the person can use one", () => {
		const said = "1 limit reset available, expires 2027-01-04: only the person can use one, so tell them";
		assert.deepEqual(reasonOf(resets), [`${USED_UP}. ${said}. ${GAP}`, [{ subscription: "Claude Code", resets }]]);
	});

	it("are not told as a way out for a limit they don't bring back", () => {
		const other = { ...resets, periods: ["5h"] };
		assert.deepEqual(reasonOf(other), [`${USED_UP}. ${GAP}`, [{ subscription: "Claude Code", resets: other }]]);
	});

	it("are no word where there are none, none are reported, or they have expired", () => {
		for (const none of [undefined, { available: 0 }, { available: 1, expiresAt: PAST }])
			assert.deepEqual(reasonOf(none), [`${USED_UP}. ${GAP}`, undefined]);
	});
});

describe("a subscription without chat models", () => {
	it("is nowhere, whatever its provider lists", () => {
		const reports = [
			...REPORTS,
			{ ...RADIUS, id: "typesafe", title: "TypeSafe", providerKind: agyKind, limitGroups: [] },
		];
		const preferences = preferring([], reports);
		assert.ok(preferences.rules.every(({ source }) => source !== "typesafe"));
		const only = [provider(agyKind, "TypeSafe", ["jev"])];
		const report = reports.filter(({ id }) => id !== "antigravity");
		assert.deepEqual(ask({ reports: report, preferences, providers: only }), {
			...NOTHING,
		});
	});
});

describe("a signed out provider that lists no models", () => {
	const signedOut = (provider: SessionProvider): SessionProvider => ({ ...provider, signedIn: false, models: [] });
	const providers = PROVIDERS.map((each) => (each.kind === radiusKind ? each : signedOut(each)));
	const told = (answer: ReturnType<typeof ask>) =>
		answer.skipped.map(({ limitGroup, state, count, models }) => [limitGroup, state, count, models]);

	it("is told for each limit group agents may use, also when they search", () => {
		const all = [
			["Claude Code", "signedOut", 0, undefined],
			["Antigravity Gemini", "signedOut", 0, undefined],
			["Antigravity Claude & GPT", "signedOut", 0, undefined],
		];
		assert.deepEqual(told(ask({ providers })), all);
		assert.deepEqual(told(ask({ providers, query: "opus" })), all, "no one knows what it would offer");
	});

	it("is not told where nothing of it is to be used", () => {
		const preferences = preferring([...only("claude-code"), move("antigravity", "avoid", "gemini")]);
		assert.deepEqual(told(ask({ providers, preferences })), [
			["Antigravity Claude & GPT", "signedOut", 0, undefined],
		]);
	});
});

describe("models paid for by use", () => {
	/** Whatever of Radius's models is recommended while its source declares `limitGroups` and the rules are `rules`. */
	const recommended = (limitGroups: UsageReport["limitGroups"], rules: ModelPreferences["rules"]) =>
		ask({
			reports: withReport({ ...RADIUS, limitGroups }),
			preferences: { enabled: true, rules },
		}).recommended.filter(({ billing }) => billing === "usage");
	const placed = { source: "radius", name: "Radius", onlySelected: false, families: [], models: [] };

	it("are never recommended where a limit group has no rule, or there is none", () => {
		assert.deepEqual(recommended([], []), [], "no limit groups");
		assert.deepEqual(recommended([{ key: "new", modelPrefixes: ["other"] }], []), [], "none of them has a rule");
		const half = [
			{ key: "old", modelPrefixes: ["claude"] },
			{ key: "new", modelPrefixes: ["other"] },
		];
		const use = { ...placed, group: "old", tier: "use" } as const;
		assert.deepEqual(names(recommended(half, [use])), ["Radius: claude-opus-5-5"], "only what was placed");
	});
});

describe("figures an earlier version kept, which don't say which models they count", () => {
	const old = (report: UsageReport): UsageReport => {
		const { covered: _covered, ...rest } = report;
		return {
			...rest,
			windows: report.windows.map(({ group: _group, modelPrefixes: _prefixes, ...window }) => window),
		};
	};

	it("count for no model, also when new ones can't be read", () => {
		const windows = [limit("Claude", 168, 10), limit("Fable", 168, 100, FABLE_ONLY)];
		for (const error of [undefined, "It answered 503."]) {
			const failed = error === undefined ? {} : { error };
			const reports = [old({ ...CLAUDE, windows, ...failed }), old({ ...AGY, ...failed })];
			const { recommended, skipped } = ask({ reports });
			assert.equal(recommended.length, 4);
			assert.deepEqual([...new Set(recommended.map(({ state }) => state))], ["unknown"]);
			assert.ok(recommended.every(({ limitingWindow }) => limitingWindow === undefined));
			assert.match(recommended[0]?.reason ?? "", error === undefined ? /don't say which models/ : /answered 503/);
			assert.deepEqual(skipped, []);
		}
	});
});

describe("a figure that is missing", () => {
	it("is unknown, never unlimited", () => {
		const never = { ...CLAUDE, windows: [], checkedAt: NO_TIME, error: "It answered 503." };
		const { recommended } = ask({ reports: withReport(never) });
		assert.equal(recommended[0]?.state, "unknown");
		assert.equal(recommended[0]?.percentLeft, undefined);
		assert.equal(
			recommended[0]?.reason,
			"What is left of its limits is unknown. No current figure for Claude Code, 5h; Claude Code, 7d. " +
				"New figures couldn't be read (It answered 503.): none were ever read",
		);
	});

	it("is said where another limit counts the model too", () => {
		const { recommended } = ask({ reports: withReport({ ...CLAUDE, windows: [limit("Claude", 168, 40)] }) });
		assert.deepEqual(
			[recommended[0]?.state, recommended[0]?.reason],
			["ok", "60% left of Claude, 7d. No current figure for Claude Code, 5h"],
		);
	});

	it("is one from before its reset: used up then says nothing of now", () => {
		const windows = [limit("Gemini", 5, 100, { group: "gemini", resetsAt: PAST })];
		const { recommended } = ask({
			reports: withReport({ ...AGY, windows, error: "agy timed out" }),
			query: "gemini",
		});
		assert.deepEqual(
			recommended.map(({ state, checkedAt, reason }) => [state, checkedAt, reason]),
			[
				[
					"unknown",
					NOW,
					"What is left of its limits is unknown. No current figure for Gemini, 5h. " +
						"New figures couldn't be read (agy timed out): these are the last ones read",
				],
			],
		);
	});

	it("keeps the last one, and its time, where new ones didn't come in time", () => {
		const checkedAt = (NOW - 600_000) as EpochMs;
		const [first] = ask({ reports: withReport({ ...CLAUDE, checkedAt }) }).recommended;
		assert.equal(first?.checkedAt, checkedAt);
		assert.match(first?.reason ?? "", /New figures didn't come in time/);
	});

	it("is that of a model no limit group has: after its source's others, if all of these are to use", () => {
		const providers = [provider(agyKind, "Antigravity", ["gemini-helium", "mystery-1"]), ...PROVIDERS.slice(0, 2)];
		const [own, others] = [preferring(), preferring([move("antigravity", "ask", "claude-gpt")])];
		assert.deepEqual(names(ask({ providers, preferences: own }).recommended).slice(2), [
			"Antigravity Gemini: gemini-helium",
			"Antigravity: mystery-1",
		]);
		const asked = ask({ providers, preferences: others }).askFirst.at(-1);
		assert.deepEqual([asked?.model, asked?.state], ["mystery-1", "unknown"]);
	});
});

describe("a query", () => {
	it("finds models by the beginnings of words, among the preferred ones alone", () => {
		assert.deepEqual(names(ask({ query: "OPUS" }).recommended), [
			"Claude Code: claude-opus-5-5",
			"Antigravity Claude & GPT: claude-opus-5-5",
		]);
		assert.equal(ask({ query: "opus" }).outsidePreferences, undefined);
		assert.deepEqual(names(ask({ query: "radius deep" }).askFirst), ["Radius: deepseek-v4"]);
		assert.deepEqual(ask({ query: "nothing" }), { ...NOTHING });
	});

	it("says so when it finds only models that are avoided or not selected", () => {
		const preferences = preferring([move("antigravity", "avoid", "gemini"), ...only("radius", "deepseek")]);
		const avoided = ask({ preferences, query: "gemini" });
		assert.deepEqual(avoided.recommended, []);
		assert.deepEqual(avoided.outsidePreferences, [
			{
				provider: "id of Antigravity",
				providerName: "Antigravity",
				model: "gemini-helium",
				name: "gemini-helium",
				limitGroup: "Antigravity Gemini",
				why: "avoided",
			},
		]);
		assert.match(avoided.note ?? "", /outside the person's preferences/);
		assert.equal(ask({ preferences, query: "grok" }).outsidePreferences?.[0]?.why, "notSelected");
		assert.deepEqual(names(ask({ preferences }).askFirst), ["Radius: deepseek-v4"]);
	});
});

describe("model providers", () => {
	it("are only those the source is about: another sign-in to Radius has another balance", () => {
		const own = provider("pi.providers.radius" as KindName, "My Radius", ["grok-4.7", "kimi-k3"]);
		const { askFirst, otherProviders } = ask({ providers: [...PROVIDERS, own] });
		assert.ok(askFirst.every(({ providerName }) => providerName === "Radius"));
		assert.deepEqual(otherProviders, [{ provider: "id of My Radius", name: "My Radius", models: 2 }]);
	});

	it("are Pi Roam's own of the source's id where it names no kind", () => {
		const { providerKind: _kind, ...acme } = { ...CLAUDE, id: "anthropic" };
		const providers = [provider("pi.providers.anthropic" as KindName, "Work", ["claude-opus-5-5"])];
		assert.equal(ask({ reports: [acme], providers }).recommended[0]?.providerName, "Work");
	});

	it("signed in twice are both offered, the nearest first, their shared figures told as such", () => {
		const providers = [
			provider(claudeKind, "Far", ["claude-opus-5-5"], { depth: 2 }),
			provider(claudeKind, "Near", ["claude-opus-5-5"], { depth: 0 }),
		];
		const { recommended } = ask({ providers });
		assert.deepEqual(
			recommended.map(({ provider }) => provider),
			["id of Near", "id of Far"],
		);
		assert.match(recommended[0]?.reason ?? "", /perhaps not of this one/);
		const [far] = ask({ providers, query: "far" }).recommended;
		assert.equal(far?.provider, "id of Far");
		assert.match(far?.reason ?? "", /perhaps not of this one/, "also where the query finds one of them alone");
	});

	it("signed in twice have each skipped model told once", () => {
		const both = ["claude-fable-5-1", "claude-opus-5-5"];
		const providers = [provider(claudeKind, "Work", both), provider(claudeKind, "Home", both)];
		const windows = [limit("Claude", 168, 20), limit("Fable", 168, 100, FABLE_ONLY)];
		const { skipped } = ask({ providers, reports: withReport({ ...CLAUDE, windows }) });
		assert.deepEqual(
			skipped.map(({ count, models }) => [count, models]),
			[[1, ["claude-fable-5-1"]]],
		);
	});
});

describe("the figures an answer needs", () => {
	it("are those of the preferred models it is about, not of what is avoided", () => {
		const preferences = preferring([move("claude-code", "avoid")]);
		const input = { preferences, reports: REPORTS, providers: PROVIDERS, now: NOW };
		assert.deepEqual([...sourcesInQuestion(input)].sort(), ["antigravity", "radius"]);
		assert.deepEqual(sourcesInQuestion({ ...input, query: "gemini" }), ["antigravity"]);
	});
});
