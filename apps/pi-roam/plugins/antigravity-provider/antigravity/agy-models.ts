// The models `agy models` lists, as Pi Roam model definitions. The CLI lists one row per model and thinking level
// (`gemini-helium-low`); its ACP server takes the model and the level apart, and so does Pi Roam's model picker.

import type { Api, Model } from "@earendil-works/pi-roam/v1";
import { ANTIGRAVITY_API_ID, ANTIGRAVITY_PROVIDER_ID } from "../own.ts";

/** The thinking levels agy knows, lowest first. Each is Pi Roam's level of the same name. */
export const AGY_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

/** A thinking level agy knows. */
export type AgyLevel = (typeof AGY_LEVELS)[number];

/** One model of `agy models`, its rows for each thinking level put together. */
export type AgyModel = {
	readonly id: string;
	readonly name: string;
	/** The thinking levels it is listed with, lowest first; empty when its thinking can't be set. */
	readonly levels: readonly AgyLevel[];
};

const ROW = /^([A-Za-z0-9][\w.-]*)\t+(.+)$/;
const LEVEL_SUFFIX = /^(.+)-(low|medium|high|xhigh|max)$/;

/** Reads `agy models`' output. */
export function parseAgyModels(stdout: string): AgyModel[] {
	const found = new Map<string, { name: string; levels: Set<AgyLevel> }>();
	for (const line of stdout.split(/\r?\n/)) {
		const [, slug, label] = ROW.exec(line.trim()) ?? [];
		if (slug === undefined || label === undefined) continue;
		const [, base = slug, level] = LEVEL_SUFFIX.exec(slug) ?? [];
		const model = found.get(base) ?? {
			name: level === undefined ? label : label.replace(/\s*\([^()]*\)$/, ""),
			levels: new Set<AgyLevel>(),
		};
		if (level !== undefined) model.levels.add(level as AgyLevel);
		found.set(base, model);
	}
	return [...found].map(([id, { name, levels }]) => ({
		id,
		name,
		levels: AGY_LEVELS.filter((level) => levels.has(level)),
	}));
}

/** The model's Pi Roam definition. Its thinking levels travel in `thinkingLevelMap`, all the worker needs of them. */
export function agyModelDefinition({ id, name, levels }: AgyModel): Model<Api> {
	const levelMap = Object.fromEntries(AGY_LEVELS.map((level) => [level, levels.includes(level) ? level : null]));
	return {
		id,
		name,
		api: ANTIGRAVITY_API_ID as Api,
		provider: ANTIGRAVITY_PROVIDER_ID,
		baseUrl: "",
		reasoning: levels.length > 0,
		...(levels.length > 0 ? { thinkingLevelMap: { off: null, minimal: null, ...levelMap } } : {}),
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		// The context size `agy acp` reports for each family.
		contextWindow: id.startsWith("claude-") ? 1_000_000 : 1_048_576,
		maxTokens: 65_536,
	};
}
