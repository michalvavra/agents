import type { Api, Model } from "@earendil-works/pi-ai";
import { CLAUDE_CODE_API_ID, CLAUDE_CODE_PROVIDER_ID } from "../own.ts";
import { claudeCodeRuntime } from "./claude-code-runtime.ts";

export { CLAUDE_CODE_API_ID, CLAUDE_CODE_PROVIDER_ID } from "../own.ts";

/** The Claude Code route and thinking capabilities carried by a Roam model definition across the server/worker boundary. */
export interface ClaudeCodeRouteMetadata {
	route: string;
	nativeToolChanges: boolean;
	adaptiveThinking: boolean;
	disabledThinking: boolean;
}

/** A pi-ai model definition with the Claude Code routing metadata its worker needs. */
export type ClaudeCodeModel = Model<typeof CLAUDE_CODE_API_ID> & {
	claudeCodeRoute: ClaudeCodeRouteMetadata;
};

/** One selectable model row returned by Claude Code's model-catalog probe. */
export interface DiscoveredClaudeCodeModel {
	value: string;
	resolvedModel?: string;
	displayName: string;
	description: string;
	supportsEffort?: boolean;
	supportedEffortLevels?: Array<"low" | "medium" | "high" | "xhigh" | "max">;
	supportsAdaptiveThinking?: boolean;
	supportsFastMode?: boolean;
	supportsAutoMode?: boolean;
}

let BUILTIN_ANTHROPIC_MODELS: Readonly<Record<string, Model<Api>>> = {};
let catalogPrepared = false;
const NATIVE_ROUTE_BY_ID = new Map<string, string>();
const NATIVE_TOOL_CHANGES_BY_ID = new Map<string, boolean>();
const ADAPTIVE_THINKING_BY_ID = new Map<string, boolean>();
const DISABLED_THINKING_BY_ID = new Map<string, boolean>();

const FALLBACK_DISCOVERY: DiscoveredClaudeCodeModel[] = [
	{
		value: "opus[1m]",
		resolvedModel: "claude-opus-5-5[1m]",
		displayName: "Opus (1M context)",
		description: "Opus 5.5 with 1M context · Best for everyday, complex tasks",
		supportsEffort: true,
		supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
		supportsAdaptiveThinking: true,
		supportsFastMode: true,
		supportsAutoMode: true,
	},
	{
		value: "claude-fable-5-1[1m]",
		resolvedModel: "claude-fable-5-1",
		displayName: "Fable",
		description: "Fable 5.1 · Most capable for the hardest and longest-running tasks",
		supportsEffort: true,
		supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
		supportsAdaptiveThinking: true,
		supportsAutoMode: true,
	},
	{
		value: "sonnet",
		resolvedModel: "claude-sonnet-5",
		displayName: "Sonnet",
		description: "Sonnet 5 · Efficient for routine tasks",
		supportsEffort: true,
		supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
		supportsAdaptiveThinking: true,
		supportsAutoMode: true,
	},
	{
		value: "haiku",
		resolvedModel: "claude-haiku-4-5-20251001",
		displayName: "Haiku",
		description: "Haiku 4.5 · Fastest for quick answers",
	},
];

const ALIASES: Record<string, string> = {
	sonnet: "claude-sonnet-5",
	haiku: "claude-haiku-4-5-20251001",
	"claude-haiku-4-5": "claude-haiku-4-5-20251001",
	opus: "claude-opus-5-5",
	fable: "claude-fable-5-1",
};

function withoutContextSuffix(model: string): string {
	return model.replace(/\[1m\]$/u, "");
}

function canonicalModelId(info: DiscoveredClaudeCodeModel): string {
	return withoutContextSuffix(info.resolvedModel || ALIASES[withoutContextSuffix(info.value)] || info.value);
}

function fallbackModel(info: DiscoveredClaudeCodeModel, id: string): Model<typeof CLAUDE_CODE_API_ID> {
	const supported = info.supportedEffortLevels;
	const thinkingLevelMap = supported?.length
		? (Object.fromEntries(supported.map((level) => [level, level])) as ClaudeCodeModel["thinkingLevelMap"])
		: undefined;
	return {
		id,
		name: `${info.displayName} (Claude Code)`,
		api: CLAUDE_CODE_API_ID,
		provider: CLAUDE_CODE_PROVIDER_ID,
		baseUrl: "process://claude-code",
		reasoning: info.supportsAdaptiveThinking === true || info.supportsEffort === true,
		...(thinkingLevelMap ? { thinkingLevelMap } : {}),
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: /\b1M context\b/iu.test(info.description) ? 1_000_000 : 200_000,
		maxTokens: 64_000,
	};
}

/** Whether Anthropic's compatibility flags allow native mid-conversation tool blocks. */
function anthropicSupportsNativeToolChanges(model: Model<Api> | undefined): boolean {
	const compat = model?.compat as { supportsMidConvoToolChanges?: boolean } | undefined;
	return compat?.supportsMidConvoToolChanges === true;
}

function fromBuiltin(id: string, builtin: Model<Api>): Model<typeof CLAUDE_CODE_API_ID> {
	const { api: _api, provider: _provider, baseUrl: _baseUrl, compat: _compat, ...metadata } = builtin;
	return {
		...metadata,
		id,
		name: builtin.name,
		api: CLAUDE_CODE_API_ID,
		provider: CLAUDE_CODE_PROVIDER_ID,
		baseUrl: "process://claude-code",
	};
}

/** Loads the host's Anthropic metadata before synchronous route and thinking helpers are used. */
export async function prepareClaudeCodeModelCatalog(): Promise<void> {
	const runtime = await claudeCodeRuntime();
	BUILTIN_ANTHROPIC_MODELS = runtime.builtinAnthropicModels;
	catalogPrepared = true;
}

/** Throws a searchable error when a synchronous helper is called before host initialization finished. */
function requireClaudeCodeModelCatalog(): void {
	if (!catalogPrepared) throw new Error("claude-code: the model catalog is still loading");
}

/** Convert a Claude Code catalog row into a Pi model with routing metadata that survives Roam's JSON delivery. */
export async function claudeCodeModelFromDiscovery(info: DiscoveredClaudeCodeModel): Promise<ClaudeCodeModel> {
	await prepareClaudeCodeModelCatalog();
	const id = canonicalModelId(info);
	const builtin = BUILTIN_ANTHROPIC_MODELS[id];
	const nativeToolChanges = anthropicSupportsNativeToolChanges(builtin);
	const adaptiveThinking = info.supportsAdaptiveThinking === true;
	const disabledThinking = builtin ? builtin.thinkingLevelMap?.off !== null : info.supportsAdaptiveThinking !== true;
	NATIVE_ROUTE_BY_ID.set(id, info.value);
	NATIVE_TOOL_CHANGES_BY_ID.set(id, nativeToolChanges);
	ADAPTIVE_THINKING_BY_ID.set(id, adaptiveThinking);
	DISABLED_THINKING_BY_ID.set(id, disabledThinking);
	const model = builtin ? fromBuiltin(id, builtin) : fallbackModel(info, id);
	return {
		...model,
		claudeCodeRoute: {
			route: info.value,
			nativeToolChanges,
			adaptiveThinking,
			disabledThinking,
		},
	};
}

/** The fallback Claude Code catalog, used until the installed CLI answers a discovery probe. */
export async function claudeCodeFallbackModels(): Promise<ClaudeCodeModel[]> {
	await prepareClaudeCodeModelCatalog();
	return Promise.all(FALLBACK_DISCOVERY.map(claudeCodeModelFromDiscovery));
}

/**
 * The models to offer from Claude Code's catalog rows. Its "default" row only repeats a model listed by name, so it is
 * left out; a default no other row names is offered as the model it stands for.
 */
export async function claudeCodeModelsFromDiscovery(
	rows: readonly DiscoveredClaudeCodeModel[],
): Promise<ClaudeCodeModel[]> {
	const named = rows.filter(({ value }) => value !== "default");
	const ids = new Set(named.map(canonicalModelId));
	const unnamed = rows.filter(
		({ value, resolvedModel }) =>
			value === "default" && resolvedModel !== undefined && !ids.has(withoutContextSuffix(resolvedModel)),
	);
	const offered = [...unnamed, ...named];
	return Promise.all((offered.length === 0 ? rows : offered).map(claudeCodeModelFromDiscovery));
}

function routeMetadata(model: string | Model<Api>): ClaudeCodeRouteMetadata | undefined {
	return typeof model === "string" ? undefined : (model as Partial<ClaudeCodeModel>).claudeCodeRoute;
}

function modelId(model: string | Model<Api>): string {
	return typeof model === "string" ? model : model.id;
}

/** The route Claude Code should receive for a model id or a Roam-delivered model definition. */
export function nativeClaudeCodeModel(model: string | Model<Api>): string {
	requireClaudeCodeModelCatalog();
	const metadata = routeMetadata(model);
	if (metadata) return metadata.route;
	const id = modelId(model);
	const direct = NATIVE_ROUTE_BY_ID.get(id);
	if (direct) return direct;
	if (id === "default") return id;
	const canonical = canonicalRoute(id);
	return id.endsWith("[1m]") ? `${canonical}[1m]` : canonical;
}

function canonicalRoute(model: string): string {
	const withoutSuffix = withoutContextSuffix(model);
	return ALIASES[withoutSuffix] ?? withoutSuffix;
}

/** Whether Claude Code reports adaptive thinking for this model. Unknown models are assumed to support it. */
export function supportsClaudeCodeAdaptiveThinking(model: string | Model<Api>): boolean {
	requireClaudeCodeModelCatalog();
	const metadata = routeMetadata(model);
	if (metadata) return metadata.adaptiveThinking;
	const id = modelId(model);
	const canonical = canonicalRoute(id);
	return ADAPTIVE_THINKING_BY_ID.get(id) ?? ADAPTIVE_THINKING_BY_ID.get(canonical) ?? true;
}

/** Whether the API accepts `thinking: { type: "disabled" }` for this model. */
export function supportsClaudeCodeDisabledThinking(model: string | Model<Api>): boolean {
	requireClaudeCodeModelCatalog();
	const metadata = routeMetadata(model);
	if (metadata) return metadata.disabledThinking;
	const id = modelId(model);
	const canonical = canonicalRoute(id);
	const known = DISABLED_THINKING_BY_ID.get(id) ?? DISABLED_THINKING_BY_ID.get(canonical);
	if (known !== undefined) return known;
	const builtin = BUILTIN_ANTHROPIC_MODELS[canonical];
	return builtin ? builtin.thinkingLevelMap?.off !== null : !supportsClaudeCodeAdaptiveThinking(id);
}

/** Whether Anthropic currently accepts native mid-conversation tool blocks for this route. */
export function supportsClaudeCodeNativeToolChanges(model: string | Model<Api>): boolean {
	requireClaudeCodeModelCatalog();
	const metadata = routeMetadata(model);
	if (metadata) return metadata.nativeToolChanges;
	const id = modelId(model);
	const canonical = canonicalRoute(id);
	return (
		NATIVE_TOOL_CHANGES_BY_ID.get(id) ??
		NATIVE_TOOL_CHANGES_BY_ID.get(canonical) ??
		anthropicSupportsNativeToolChanges(BUILTIN_ANTHROPIC_MODELS[canonical])
	);
}

/** A fallback model for a discovered Claude Code route, with an optional display label. */
export async function claudeCodeModelForDiscoveredRoute(
	route: string,
	label?: string,
): Promise<ClaudeCodeModel | undefined> {
	const models = await claudeCodeFallbackModels();
	const canonical = withoutContextSuffix(ALIASES[withoutContextSuffix(route)] ?? route);
	const known = models.find((model) => model.id === canonical);
	return known ? { ...known, name: label ? `${label} (Claude Code)` : known.name } : undefined;
}
