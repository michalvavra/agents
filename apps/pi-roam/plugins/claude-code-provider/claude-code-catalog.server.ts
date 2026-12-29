// The Claude Code provider on the server: the official CLI's status, its discovered models, and request authorization.
// The CLI owns the credential. This plugin passes only optional CLI environment settings to a session worker.

import {
	type Ctx,
	epochNow,
	type FacetHost,
	invalid,
	method,
	obj,
	type PiRoamPrincipal,
	unknown,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	ModelCatalog,
	ModelId,
	type ModelProviderInfo,
	ModelsRefreshedAt,
	PromptCache,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	type ModelDefinitionSource,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import {
	type ClaudeCodeStatus,
	discoverClaudeCodeModels,
	getClaudeCodeStatus,
	getClaudeCodeVersion,
} from "./claude-code/claude-code-cli.ts";
import {
	type ClaudeCodeModel,
	claudeCodeFallbackModels,
	claudeCodeModelsFromDiscovery,
} from "./claude-code/claude-code-model-catalog.ts";
import { ClaudeCodeCliStatus, ClaudeCodeProviderKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { CLAUDE_CODE_ENV_NAMES, CLAUDE_CODE_PROVIDER_ID, CLAUDE_CODE_PROVIDER_NAME } from "./own.ts";
import { claudeCodeProviderPlugin } from "./plugin.ts";

/** The server's live Claude Code catalog and the model definitions a session worker fetches. */
const ClaudeCodeCatalog = claudeCodeProviderPlugin.local("catalog", {
	version: 1,
	params: {},
	members: {
		rows: ModelRows,
		catalog: ModelCatalog,
		refreshedAt: ModelsRefreshedAt,
		cliStatus: ClaudeCodeCliStatus,
		definition: method(obj({ model: ModelId }), unknown()),
		refresh: method(obj({})),
	},
});

/** The provider's prompt cache settings, stored with its thing. */
const PromptCacheValue = claudeCodeProviderPlugin.thingValue(ClaudeCodeProviderKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** The CLI's status with its version. */
type CheckedStatus = ClaudeCodeStatus & { readonly version?: string };

type CatalogState = {
	readonly checking: boolean;
	readonly status: CheckedStatus;
	readonly models: readonly ClaudeCodeModel[];
	readonly catalog: ModelCatalog;
	readonly refreshedAt: ModelsRefreshedAt;
};

const LISTED: ModelCatalog = { kind: "listed" };
const NO_REFRESH: ModelsRefreshedAt = { kind: "none" };
const NEVER_REFRESHED: ModelsRefreshedAt = { kind: "never" };
const INITIAL_STATE: CatalogState = {
	checking: true,
	status: { available: false, loggedIn: false, subscription: false },
	models: [],
	catalog: LISTED,
	refreshedAt: NO_REFRESH,
};

/** A plan as Claude Code names it, for people: `max_20x` is "Max 20x". */
export function planName(plan: string | undefined): string | undefined {
	return plan
		?.split("_")
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join(" ");
}

/** The CLI status as the kind's public state, including whether the first check is still running. */
function cliStatusView(state: CatalogState): ClaudeCodeCliStatus {
	return {
		checking: state.checking,
		available: state.status.available,
		loggedIn: state.status.loggedIn,
		subscription: state.status.subscription,
		version: state.status.version,
		path: state.status.command,
		account: state.status.account,
		plan: planName(state.status.planTier ?? state.status.plan),
		detail: state.status.detail,
		diagnostic: state.status.diagnostic,
	};
}

/** A catalog failure with the CLI's own diagnostic, never a credential. */
function catalogFailure(status: ClaudeCodeStatus): ModelCatalog {
	return {
		kind: "failed",
		message: messages.message("catalogFailed"),
		details: status.detail ?? "Claude Code status check failed",
	};
}

/** An unknown thrown value as text for the Settings detail and a failed refresh. */
function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** The optional CLI settings sent to a worker; no credential or unrelated server environment is included. */
function claudeCodeRequestEnvironment(): Record<string, string> {
	const env: Record<string, string> = {};
	for (const name of CLAUDE_CODE_ENV_NAMES) {
		const value = process.env[name];
		if (value !== undefined) env[name] = value;
	}
	return env;
}

/** Serves the seeded Claude Code provider and its live CLI catalog on `host`. */
export function serveClaudeCodeProvider(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ClaudeCodeCatalog, (_params, self) => {
		const state = self.writable<CatalogState>(INITIAL_STATE);
		let running: Promise<void> | undefined;

		const refreshCatalog = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			const found = await getClaudeCodeStatus(process.env, ctx.abortSignal);
			const version = found.command && (await getClaudeCodeVersion(found.command, process.env, ctx.abortSignal));
			const status: CheckedStatus = { ...found, version: version || undefined };
			if (!status.available || !status.loggedIn) {
				const failed = !status.available || status.diagnostic === true;
				state.set({
					checking: false,
					status,
					models: [],
					catalog: failed ? catalogFailure(status) : LISTED,
					refreshedAt: NO_REFRESH,
				});
				if (failed) throw new Error(status.detail ?? "Claude Code is not available");
				return;
			}

			// The fallback catalog keeps the provider usable if discovery is unavailable.
			const fallbackModels = await claudeCodeFallbackModels();
			state.set({
				checking: false,
				status,
				models: fallbackModels,
				catalog: LISTED,
				refreshedAt: NEVER_REFRESHED,
			});
			try {
				const discovered = await discoverClaudeCodeModels(process.env, ctx.abortSignal);
				const models = await claudeCodeModelsFromDiscovery(discovered);
				state.set({
					checking: false,
					status,
					models,
					catalog: LISTED,
					refreshedAt: { kind: "refreshed", at: epochNow() },
				});
			} catch (error) {
				state.set({
					checking: false,
					status: { ...status, detail: `Claude Code model discovery failed: ${errorText(error)}` },
					models: fallbackModels,
					catalog: LISTED,
					refreshedAt: NEVER_REFRESHED,
				});
				throw error;
			}
		};

		const runRefresh = (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			if (running !== undefined) return running;
			const attempt = refreshCatalog(ctx);
			running = attempt;
			void attempt.then(
				() => {
					if (running === attempt) running = undefined;
				},
				() => {
					if (running === attempt) running = undefined;
				},
			);
			return attempt;
		};

		// Check at start. A discovery failure stays visible in Settings and leaves the fallback models in place.
		self.onLive((ctx) => {
			void runRefresh(ctx).catch(() => {});
		});

		return {
			rows: modelRows(
				self,
				self.derive([state], ([now]) => now.models.map((model) => modelInfo(model))),
			),
			catalog: self.derive([state], ([now]) => now.catalog),
			refreshedAt: self.derive([state], ([now]) => now.refreshedAt),
			cliStatus: self.derive([state], ([now]) => cliStatusView(now)),
			definition: async ({ model }) => {
				const found = state.value.models.find((candidate) => candidate.id === model);
				return found === undefined ? null : modelDefinition(found);
			},
			refresh: async (_args, ctx) => {
				await runRefresh(ctx);
				return null;
			},
		};
	});

	thingServer(host, ClaudeCodeProviderKind, {
		values: [PromptCacheValue],
		implement: ({ thing, self }) => {
			const offered = self.get(ClaudeCodeCatalog, {});
			const promptCache = PromptCacheValue.at(self, thing);
			return {
				info: self.derive([offered.cliStatus, offered.catalog], ([status, catalog]): ModelProviderInfo => ({
					providerType: CLAUDE_CODE_PROVIDER_ID as ProviderTypeId,
					providerName: CLAUDE_CODE_PROVIDER_NAME,
					method: status.subscription ? "oauth" : "api_key",
					status: status.available && status.loggedIn ? "signedIn" : "signInAgain",
					catalog,
				})),
				cliStatus: offered.cliStatus,
				models: self.list("models", offered.rows).value,
				authorize: async () => {
					const status = offered.cliStatus.value;
					if (!status.available || !status.loggedIn) {
						throw invalid("args", "michalvavra.claude-code-provider: Claude Code is not ready", {
							message: status.detail ?? messages.message("signInAgain"),
						});
					}
					return {
						auth: { apiKey: "external-process" },
						env: claudeCodeRequestEnvironment(),
						source: "Claude Code CLI",
					};
				},
				signInAgain: async () => {
					throw invalid("args", "michalvavra.claude-code-provider: Claude Code manages its own login", {
						message: messages.message("signInAgain"),
					});
				},
				modelsRefreshedAt: offered.refreshedAt,
				refreshModels: (_args, ctx) => offered.refresh({}, ctx),
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
			};
		},
	});
}

/** The Claude Code model definitions served to Roam's model pickers and session workers. */
export const CLAUDE_CODE_MODEL_DEFINITIONS: ModelDefinitionSource = {
	kind: ClaudeCodeProviderKind.name,
	definition: async (_thing, model, ctx) => {
		const offered = await ctx.get(ClaudeCodeCatalog, {});
		return ((await offered.definition({ model }, ctx)) ?? undefined) as
			| ReturnType<typeof modelDefinition>
			| undefined;
	},
};
