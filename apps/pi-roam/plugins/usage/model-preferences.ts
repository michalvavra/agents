// The model preferences as rules: where a limit group nobody has placed yet stands, what one change makes of them, and
// which models a rule takes in. Pure.

import type { ModelPreferences, PreferenceEdit, PreferenceRule, PreferenceTier, UsageReport } from "./contract.ts";
import { limitGroupName } from "./limit-groups.ts";
import { modelFamilyOf } from "./model-families.ts";

/** The tiers as the settings show them. */
export const PREFERENCE_TIERS: readonly PreferenceTier[] = ["use", "ask", "avoid"];

/** The tiers' headings, by their texts' keys. */
export const PREFERENCE_TIER_TITLES = { use: "tierUse", ask: "tierAsk", avoid: "tierAvoid" } as const;

/** Makes a change; whether it was made. */
export type EditPreferences = (edit: PreferenceEdit) => Promise<boolean>;

/** What tells one rule from another. */
export type PreferenceKey = Pick<PreferenceRule, "source" | "group">;

/** `rule`'s key as one string: for lists, and to find its row on the page. */
export function preferenceKeyText({ source, group }: PreferenceKey): string {
	return JSON.stringify([source, group]);
}

/** The key `text` stands for, as `preferenceKeyText` wrote it. */
export function preferenceKeyOf(text: string): PreferenceKey {
	const [source, group] = JSON.parse(text) as [string, string];
	return { source, group };
}

/** Whether `a` and `b` are about the same limit group. */
export function isSamePreference(a: PreferenceKey, b: PreferenceKey): boolean {
	return a.source === b.source && a.group === b.group;
}

/**
 * `saved` with a rule for every limit group of `reports`. One not saved yet comes after all that are: a subscription at
 * the end of what agents use, and what is paid for by use at the end of what they ask for first. A saved rule keeps its
 * place while its source is gone.
 */
export function withReportedGroups(saved: ModelPreferences, reports: readonly UsageReport[]): ModelPreferences {
	const reported = reports.flatMap((report) =>
		report.limitGroups.map((group): PreferenceRule => ({
			source: report.id,
			group: group.key,
			name: limitGroupName(report, group),
			tier: report.billing === "subscription" ? "use" : "ask",
			onlySelected: false,
			families: [],
			models: [],
		})),
	);
	const kept = saved.rules.map((rule) => {
		const name = reported.find((other) => isSamePreference(other, rule))?.name;
		return name === undefined ? rule : { ...rule, name };
	});
	const added = reported.filter((rule) => !saved.rules.some((other) => isSamePreference(other, rule)));
	return { enabled: saved.enabled, rules: [...kept, ...added] };
}

/** `preferences` after `edit`; as they were where it names a limit group that is gone. */
export function editPreferences(preferences: ModelPreferences, edit: PreferenceEdit): ModelPreferences {
	if (edit.kind === "enable") return { ...preferences, enabled: edit.on };
	const { rules } = preferences;
	const rule = rules.find((other) => isSamePreference(other, edit));
	if (rule === undefined) return preferences;
	if (edit.kind === "move") {
		const { tier, before } = edit;
		if (before !== null && isSamePreference(before, rule)) return preferences;
		const others = rules.filter((other) => other !== rule);
		const at = others.findIndex((other) => before !== null && other.tier === tier && isSamePreference(other, before));
		return { ...preferences, rules: others.toSpliced(at < 0 ? others.length : at, 0, { ...rule, tier }) };
	}
	const changed = { ...rule, ...selectionChange(rule, edit) };
	return { ...preferences, rules: rules.map((other) => (other === rule ? changed : other)) };
}

/** What `edit` changes of the models `rule` takes in. */
function selectionChange(
	{ families, models }: PreferenceRule,
	edit: Extract<PreferenceEdit, { kind: "onlySelected" | "family" | "model" }>,
): Partial<PreferenceRule> {
	const toggled = (list: readonly string[], item: string) => {
		const others = list.filter((other) => other !== item);
		return edit.on ? [...others, item] : others;
	};
	switch (edit.kind) {
		case "onlySelected":
			return { onlySelected: edit.on };
		case "family":
			return { families: toggled(families, edit.family) };
		case "model":
			return { models: toggled(models, edit.model) };
	}
}

/** Whether `rule` takes in the model `id` of its limit group. */
export function isSelectedModel({ onlySelected, families, models }: PreferenceRule, id: string): boolean {
	return !onlySelected || models.includes(id) || families.includes(modelFamilyOf(id).key);
}
