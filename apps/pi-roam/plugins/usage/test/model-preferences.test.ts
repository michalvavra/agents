// The preferences' rules: where a limit group nobody placed stands, and what each change makes of them. Pure.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_MODEL_PREFERENCES, type ModelPreferences, type PreferenceTier } from "../contract.ts";
import {
	editPreferences,
	isSelectedModel,
	PREFERENCE_TIERS,
	preferenceKeyOf,
	preferenceKeyText,
	withReportedGroups,
} from "../model-preferences.ts";
import { NO_TIME } from "@earendil-works/pi-roam/v1";
import { PAID, PLAN } from "./held-usage.ts";

const NEVER = { windows: [], checkedAt: NO_TIME };
const RADIUS = { id: "radius", title: "Radius", ...PAID, ...NEVER };
const CLAUDE = { id: "claude-code", title: "Claude Code", ...PLAN, ...NEVER };
const AGY = {
	id: "antigravity",
	title: "Antigravity",
	...PLAN,
	limitGroups: [
		{ key: "gemini", label: "Gemini" },
		{ key: "claude-gpt", label: "Claude & GPT" },
	],
	...NEVER,
};

/** The names by tier. */
const shown = ({ rules }: ModelPreferences) =>
	Object.fromEntries(
		PREFERENCE_TIERS.map((tier) => [tier, rules.filter((rule) => rule.tier === tier).map(({ name }) => name)]),
	);
const move = (source: string, tier: PreferenceTier, before: string | null, group = "default") =>
	({
		kind: "move",
		source,
		group,
		tier,
		before: before === null ? null : { source: before, group: "default" },
	}) as const;

const ALL = withReportedGroups(DEFAULT_MODEL_PREFERENCES, [RADIUS, CLAUDE, AGY]);

describe("a limit group nobody has placed", () => {
	it("is to use for a subscription, and to ask for where each answer is paid for", () => {
		assert.deepEqual(shown(ALL), {
			use: ["Claude Code", "Antigravity Gemini", "Antigravity Claude & GPT"],
			ask: ["Radius"],
			avoid: [],
		});
		assert.equal(ALL.enabled, false);
	});

	it("comes after everything that was placed", () => {
		const saved = editPreferences(withReportedGroups(DEFAULT_MODEL_PREFERENCES, [AGY]), move("radius", "ask", null));
		const { use } = shown(withReportedGroups(saved, [CLAUDE, AGY]));
		assert.deepEqual(use, ["Antigravity Gemini", "Antigravity Claude & GPT", "Claude Code"]);
	});
});

describe("a placed limit group", () => {
	it("keeps its place and its name while its source is gone, and takes a new name when it is back", () => {
		const saved = editPreferences(ALL, move("claude-code", "avoid", null));
		assert.deepEqual(shown(withReportedGroups(saved, [])), shown(saved));
		const back = withReportedGroups(saved, [{ ...CLAUDE, title: "Claude" }]);
		assert.deepEqual(shown(back).avoid, ["Claude"]);
	});

	it("moves before another, to a tier's end, and there too when the other is gone from the tier", () => {
		const first = editPreferences(ALL, move("antigravity", "use", "claude-code", "gemini"));
		assert.deepEqual(shown(first).use, ["Antigravity Gemini", "Claude Code", "Antigravity Claude & GPT"]);
		const last = editPreferences(first, move("antigravity", "use", null, "gemini"));
		assert.deepEqual(shown(last).use, ["Claude Code", "Antigravity Claude & GPT", "Antigravity Gemini"]);
		const elsewhere = editPreferences(last, move("claude-code", "ask", "antigravity"));
		assert.deepEqual(shown(elsewhere).ask, ["Radius", "Claude Code"]);
	});

	it("stays as it is for a change of one that is gone, or before itself", () => {
		assert.equal(editPreferences(ALL, move("gone", "avoid", null)), ALL);
		assert.equal(editPreferences(ALL, move("radius", "ask", "radius")), ALL);
	});
});

describe("a rule's key", () => {
	it("reads back from its text, whatever its names hold", () => {
		const key = { source: 'a"b,c', group: "d]" };
		assert.deepEqual(preferenceKeyOf(preferenceKeyText(key)), key);
	});
});

describe("two people's changes", () => {
	it("both count, whichever comes first", () => {
		const a = move("radius", "use", "claude-code");
		const b = { kind: "family", source: "radius", group: "default", family: "deepseek", on: true } as const;
		const c = { kind: "model", source: "radius", group: "default", model: "kimi-k3", on: true } as const;
		const one = [a, b, c].reduce(editPreferences, ALL);
		const other = [c, b, a].reduce(editPreferences, ALL);
		assert.deepEqual(one, other);
		assert.deepEqual(shown(one).use[0], "Radius");
	});
});

describe("the switch", () => {
	it("keeps the rules when it is turned off", () => {
		const on = editPreferences(ALL, { kind: "enable", on: true });
		assert.deepEqual(editPreferences(on, { kind: "enable", on: false }), ALL);
	});
});

describe("a limit group's models", () => {
	const key = { source: "radius", group: "default" } as const;
	const rule = (preferences: ModelPreferences) => preferences.rules.find(({ source }) => source === "radius")!;

	it("are all of them, or only the families and the models picked", () => {
		assert.ok(isSelectedModel(rule(ALL), "grok-4.7"));
		const only = editPreferences(ALL, { kind: "onlySelected", ...key, on: true });
		assert.ok(!isSelectedModel(rule(only), "grok-4.7"), "nothing is picked yet");
		const picked = [
			{ kind: "family", ...key, family: "deepseek", on: true } as const,
			{ kind: "model", ...key, model: "kimi-k3", on: true } as const,
		].reduce(editPreferences, only);
		const taken = ["deepseek-v4", "deepseek-v99", "kimi-k3", "kimi-k4"].map((id) =>
			isSelectedModel(rule(picked), id),
		);
		assert.deepEqual(taken, [true, true, true, false]);
	});

	it("are remembered while all are chosen, and let go one by one", () => {
		const picked = [
			{ kind: "model", ...key, model: "kimi-k3", on: true } as const,
			{ kind: "model", ...key, model: "kimi-k3", on: true } as const,
			{ kind: "model", ...key, model: "grok-4.7", on: true } as const,
			{ kind: "onlySelected", ...key, on: false } as const,
		].reduce(editPreferences, ALL);
		assert.deepEqual(rule(picked).models, ["kimi-k3", "grok-4.7"]);
		const fewer = editPreferences(picked, { kind: "model", ...key, model: "kimi-k3", on: false });
		assert.deepEqual(rule(fewer).models, ["grok-4.7"]);
	});
});
