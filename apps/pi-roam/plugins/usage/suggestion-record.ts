// What `available-models` knew when it answered, kept with the conversation for later stats. Scripts call the tool, and
// what they are answered is lost with them. Data alone: nothing of it goes to the model. Pure.

import type { AvailableModels, AvailableModelsInput, PlacedModel } from "./available-models.ts";
import type { PreferenceTier, UsageCredit } from "./contract.ts";
import { usableLimitResets } from "./limit-resets.ts";
import { usagePlugin } from "./plugin.ts";

/** How some models' limits stood: of the tightest one, or of the credit. Times are epoch milliseconds. */
export type RecordedStanding = {
	readonly state: "ok" | "low" | "exhausted" | "unknown" | "signedOut";
	/** What was left of `window`, in percent. */
	readonly left?: number;
	/** "Claude, 7d". */
	readonly window?: string;
	readonly resetsAt?: number;
	readonly credit?: UsageCredit;
};

/** A limit group as it was suggested. */
export type RecordedGroup = {
	/** Its source, which is the provider its models answer under, and its key there. */
	readonly source: string;
	readonly group: string;
	readonly tier: PreferenceTier;
	/** Its place in the tier, from 1. */
	readonly order: number;
	/** The rest is left out for a group to avoid, and for one without a model that was asked for. */
	readonly standing?: RecordedStanding;
	/** When the figures were read; 0: never. */
	readonly readAt?: number;
	/** Limit resets the person had. */
	readonly resets?: number;
	/** The preferred models that stood as the group, by id. */
	readonly models?: string[];
	/** The others, by how they stood. */
	readonly apart?: { readonly standing: RecordedStanding; readonly models: string[] }[];
	/** How many of the models the answer only counted. */
	readonly unlisted?: number;
};

/** One answer of `available-models`. A change of its shape is a new `v`. */
export type SuggestionRecord = {
	readonly v: 1;
	readonly at: number;
	readonly query?: string;
	/** Under how much left, in percent, a limit was low. */
	readonly lowBelowPercent: number;
	readonly groups: RecordedGroup[];
};

/** The entry of a conversation that holds a `SuggestionRecord`. It has no message, so the model never gets it. */
export const SuggestionEntry = usagePlugin.entry<SuggestionRecord>("suggestion");

function recordedStanding({ standing, provider }: PlacedModel): RecordedStanding {
	const { state, percentLeft, window, credit } = standing;
	return {
		state: provider.signedIn ? state : "signedOut",
		...(percentLeft === undefined ? {} : { left: percentLeft }),
		...(window === undefined ? {} : { window: `${window.name}, ${window.period}` }),
		...(window?.resetsAt === undefined ? {} : { resetsAt: window.resetsAt }),
		...(credit === undefined ? {} : { credit }),
	};
}

/** The record of `answer`, which was given to `input` with the preferred models `preferred`. */
export function suggestionRecord(
	{ preferences, reports, query, now }: AvailableModelsInput,
	preferred: readonly PlacedModel[],
	answer: AvailableModels,
): SuggestionRecord {
	const orders: Record<PreferenceTier, number> = { use: 0, ask: 0, avoid: 0 };
	const groups = preferences.rules.map(({ source, group, tier }): RecordedGroup => {
		orders[tier] += 1;
		const place = { source, group, tier, order: orders[tier] };
		const own = preferred.filter(({ report, group: key }) => report.id === source && key === group);
		const report = reports.find(({ id }) => id === source);
		if (report === undefined || own.length === 0) return place;
		// Two sign-ins of one provider have the same models, and the same figures.
		const alike = [...Map.groupBy(own, (each) => JSON.stringify(recordedStanding(each))).entries()]
			.map(([text, models]) => ({
				// Written a line above.
				standing: JSON.parse(text) as RecordedStanding,
				models: [...new Set(models.map(({ model }) => model.model as string))],
			}))
			// Most of them stand as the group does; a tie goes to the first.
			.sort((a, b) => b.models.length - a.models.length);
		const [most, ...apart] = alike;
		const resets = usableLimitResets(report, now)?.available;
		const unlisted = answer.omitted?.find(({ limitGroup }) => limitGroup === own[0]?.limitGroup)?.count;
		return {
			...place,
			...most,
			readAt: report.checkedAt,
			...(resets === undefined ? {} : { resets }),
			...(apart.length === 0 ? {} : { apart }),
			...(unlisted === undefined ? {} : { unlisted }),
		};
	});
	const asked = query?.trim() ?? "";
	return {
		v: 1,
		at: now,
		...(asked === "" ? {} : { query: asked }),
		lowBelowPercent: answer.lowBelowPercent,
		groups,
	};
}
