// Claude Code's models as pi-ai definitions: from the rows its catalog probe answers, or a built-in list until it does.
// Each definition carries its Claude Code route (`claudeCodeRoute`), because the server makes definitions and a session's
// worker, another process, sends requests with them. Pure: the server passes in pi-ai's Anthropic models.

import { type Api, arr, bool, checkValue, type Model, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { CLAUDE_CODE_API_ID, CLAUDE_CODE_BASE_URL, CLAUDE_CODE_PROVIDER_ID } from "./own.ts";

/** How a model is asked for in Claude Code, and what Anthropic's API accepts for it. */
export const ClaudeCodeRoute = obj({
	/** The name Claude Code takes with `--model` ("opus[1m]"). */
	route: str(),
	/** Tools may be added and removed in the middle of a conversation. */
	nativeToolChanges: bool(),
	/** It thinks by an effort; without it, by a budget of tokens. */
	adaptiveThinking: bool(),
	/** `thinking: { type: "disabled" }` is accepted. */
	disabledThinking: bool(),
	/** The effort can change from message to message. Left out by a server from before it was known. */
	effortMarkers: opt(bool()),
});
export type ClaudeCodeRoute = Static<typeof ClaudeCodeRoute>;

/** A pi-ai model definition with the route its requests take. */
export type ClaudeCodeModel = Model<typeof CLAUDE_CODE_API_ID> & { readonly claudeCodeRoute: ClaudeCodeRoute };

/** What a row of Claude Code's own model catalog must have; it has more fields. */
const RequiredRowFields = obj(
	{
		value: str(),
		resolvedModel: opt(str()),
		displayName: str(),
		description: str(),
	},
	{ open: true },
);

/** What a row may say about thinking, by field. */
const ThinkingRowFields = {
	supportsEffort: bool(),
	supportedEffortLevels: arr(str()),
	supportsAdaptiveThinking: bool(),
};

/** One row of Claude Code's own model catalog, as far as it is used. */
export type ClaudeCatalogRow = Pick<
	Static<typeof RequiredRowFields>,
	"value" | "resolvedModel" | "displayName" | "description"
> & {
	readonly supportsEffort?: boolean;
	readonly supportedEffortLevels?: readonly string[];
	readonly supportsAdaptiveThinking?: boolean;
};

/**
 * The CLI's `value` as a row; `undefined` when it names no model. A field about thinking of another type than expected
 * counts as absent: the model stays, with the thinking pi-ai knows of it.
 */
export function claudeCatalogRowOf(value: unknown): ClaudeCatalogRow | undefined {
	if (checkValue(RequiredRowFields, value) !== undefined) return undefined;
	// Checked: an object with the required fields.
	const row = { ...(value as Record<string, unknown>) };
	for (const [name, schema] of Object.entries(ThinkingRowFields)) {
		if (checkValue(schema, row[name]) !== undefined) delete row[name];
	}
	// What is left of the fields it names has their types.
	return row as ClaudeCatalogRow;
}

/** pi-ai's Anthropic models by id: names, prices and limits Claude Code's rows lack. */
export type AnthropicModels = ReadonlyMap<string, Model<Api>>;

const ALL_EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"];

/** What is offered until the installed CLI answers. */
const FALLBACK_ROWS: readonly ClaudeCatalogRow[] = [
	{
		value: "opus[1m]",
		resolvedModel: "claude-opus-5-5[1m]",
		displayName: "Opus (1M context)",
		description: "Opus 5.5 with 1M context · Best for everyday, complex tasks",
		supportsEffort: true,
		supportedEffortLevels: ALL_EFFORT_LEVELS,
		supportsAdaptiveThinking: true,
	},
	{
		value: "claude-fable-5-1[1m]",
		resolvedModel: "claude-fable-5-1",
		displayName: "Fable",
		description: "Fable 5.1 · Most capable for the hardest and longest-running tasks",
		supportsEffort: true,
		supportedEffortLevels: ALL_EFFORT_LEVELS,
		supportsAdaptiveThinking: true,
	},
	{
		value: "sonnet",
		resolvedModel: "claude-sonnet-5",
		displayName: "Sonnet",
		description: "Sonnet 5 · Efficient for routine tasks",
		supportsEffort: true,
		supportedEffortLevels: ALL_EFFORT_LEVELS,
		supportsAdaptiveThinking: true,
	},
	{
		value: "haiku",
		resolvedModel: "claude-haiku-4-5-20251001",
		displayName: "Haiku",
		description: "Haiku 4.5 · Fastest for quick answers",
	},
];

/** The model a row without `resolvedModel` means. */
const MODEL_OF_ALIAS: ReadonlyMap<string, string> = new Map([
	["sonnet", "claude-sonnet-5"],
	["haiku", "claude-haiku-4-5-20251001"],
	["claude-haiku-4-5", "claude-haiku-4-5-20251001"],
	["opus", "claude-opus-5-5"],
	["fable", "claude-fable-5-1"],
]);

function withoutContextSuffix(model: string): string {
	return model.replace(/\[1m\]$/u, "");
}

/** The id sessions store for `row`'s model, the same whatever route leads to it. */
function canonicalModelId(row: ClaudeCatalogRow): string {
	return withoutContextSuffix(row.resolvedModel || MODEL_OF_ALIAS.get(withoutContextSuffix(row.value)) || row.value);
}

/** A definition of a model pi-ai doesn't know, from its row alone: without prices, as none are known. */
function unknownModel(id: string, row: ClaudeCatalogRow): Model<typeof CLAUDE_CODE_API_ID> {
	const levels = row.supportedEffortLevels ?? [];
	// Claude Code names its levels as pi-ai does; one pi-ai lacks is never asked for.
	const thinkingLevelMap = Object.fromEntries(levels.map((level) => [level, level])) as Model<Api>["thinkingLevelMap"];
	return {
		id,
		name: `${row.displayName} (Claude Code)`,
		api: CLAUDE_CODE_API_ID,
		provider: CLAUDE_CODE_PROVIDER_ID,
		baseUrl: CLAUDE_CODE_BASE_URL,
		reasoning: row.supportsAdaptiveThinking === true || row.supportsEffort === true,
		...(levels.length > 0 ? { thinkingLevelMap } : {}),
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: /\b1M context\b/iu.test(row.description) ? 1_000_000 : 200_000,
		maxTokens: 64_000,
	};
}

/**
 * pi-ai's Anthropic `model` as Claude Code's `id`. `compat` is about Anthropic's own API. `promptCache` must stay out:
 * with it Pi keeps a conversation's cache warm by repeating its last request with `maxTokens: 1`, which matches no warm
 * Claude Code process, so it would end the one the next message continues (and use up the plan's quota).
 */
function knownModel(id: string, model: Model<Api>): Model<typeof CLAUDE_CODE_API_ID> {
	const { compat: _compat, promptCache: _promptCache, ...metadata } = model;
	return {
		...metadata,
		id,
		api: CLAUDE_CODE_API_ID,
		provider: CLAUDE_CODE_PROVIDER_ID,
		baseUrl: CLAUDE_CODE_BASE_URL,
	};
}

/** Whether pi-ai says Anthropic accepts tool changes in the middle of a conversation with `model`. */
function hasNativeToolChanges(model: Model<Api> | undefined): boolean {
	// `compat`'s type depends on the API, which `Model<Api>` leaves open: Anthropic's has this flag.
	const compat = model?.compat as { readonly supportsMidConvoToolChanges?: boolean } | undefined;
	return compat?.supportsMidConvoToolChanges === true;
}

/** Whether pi-ai says `model` thinks by an effort, not by a budget of tokens. */
function thinksAdaptively(model: Model<Api> | undefined): boolean {
	// As in `hasNativeToolChanges`.
	const compat = model?.compat as { readonly forceAdaptiveThinking?: boolean } | undefined;
	return compat?.forceAdaptiveThinking === true;
}

/** Whether pi-ai says the effort of `model` is set per message. */
function hasEffortMarkers(model: Model<Api> | undefined): boolean {
	// As in `hasNativeToolChanges`.
	const compat = model?.compat as { readonly supportsMidConvoEffort?: boolean } | undefined;
	return compat?.supportsMidConvoEffort === true;
}

/** The definition of `row`'s model. */
export function claudeModelOfRow(row: ClaudeCatalogRow, anthropic: AnthropicModels): ClaudeCodeModel {
	const id = canonicalModelId(row);
	const known = anthropic.get(id);
	const adaptiveThinking = row.supportsAdaptiveThinking === true || thinksAdaptively(known);
	return {
		...(known === undefined ? unknownModel(id, row) : knownModel(id, known)),
		claudeCodeRoute: {
			route: row.value,
			nativeToolChanges: hasNativeToolChanges(known),
			adaptiveThinking,
			disabledThinking: known === undefined ? !adaptiveThinking : known.thinkingLevelMap?.off !== null,
			effortMarkers: hasEffortMarkers(known),
		},
	};
}

/**
 * The models to offer from Claude Code's `rows`. Its "default" row only repeats a model listed by name, so it is left
 * out; a default no other row names is offered as the model it stands for.
 */
export function claudeModelsOfRows(rows: readonly ClaudeCatalogRow[], anthropic: AnthropicModels): ClaudeCodeModel[] {
	const named = rows.filter(({ value }) => value !== "default");
	const ids = new Set(named.map(canonicalModelId));
	const unnamed = rows.filter(
		(row) => row.value === "default" && row.resolvedModel !== undefined && !ids.has(canonicalModelId(row)),
	);
	const offered = [...unnamed, ...named];
	return (offered.length === 0 ? rows : offered).map((row) => claudeModelOfRow(row, anthropic));
}

/** The models offered until the installed CLI answers. */
export function fallbackClaudeModels(anthropic: AnthropicModels): ClaudeCodeModel[] {
	return claudeModelsOfRows(FALLBACK_ROWS, anthropic);
}

/** The route of `model`, a definition as the server delivered it. Throws for one this plugin's server didn't make. */
export function claudeCodeRouteOf(model: Model<Api>): ClaudeCodeRoute {
	// The definition crossed processes as JSON: its extra field is checked here.
	const { claudeCodeRoute } = model as { readonly claudeCodeRoute?: unknown };
	const problem = checkValue(ClaudeCodeRoute, claudeCodeRoute);
	if (problem !== undefined) throw new Error(`Claude Code has no route for the model ${model.id} (${problem})`);
	return claudeCodeRoute as ClaudeCodeRoute;
}
