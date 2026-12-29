// The Antigravity provider on the server: the official CLI's status, the models it lists, and request authorization.
// The CLI owns the credential. This plugin passes only the CLI's path to a session worker.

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
	CheckSchedule,
	type ModelDefinitionSource,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { type AgyCheck, checkAgy } from "./antigravity/agy-cli.ts";
import { type AgyModel, agyModelDefinition } from "./antigravity/agy-models.ts";
import { AntigravityCliStatus, AntigravityProviderKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { ANTIGRAVITY_COMMAND_ENV, ANTIGRAVITY_PROVIDER_ID, ANTIGRAVITY_PROVIDER_NAME } from "./own.ts";
import { antigravityProviderPlugin } from "./plugin.ts";

/** How long the listed models stand before the CLI is asked again, and how soon after a failure. */
const REFRESH_MS = 4 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;

/** The server's live Antigravity catalog and the model definitions a session worker fetches. */
const AntigravityCatalog = antigravityProviderPlugin.local("catalog", {
	version: 1,
	params: {},
	members: {
		rows: ModelRows,
		catalog: ModelCatalog,
		refreshedAt: ModelsRefreshedAt,
		cliStatus: AntigravityCliStatus,
		command: method(obj({}), unknown()),
		definition: method(obj({ model: ModelId }), unknown()),
		refresh: method(obj({})),
	},
});

/** The provider's prompt cache settings: every model provider has them, though agy does its caching itself. */
const PromptCacheValue = antigravityProviderPlugin.thingValue(AntigravityProviderKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** The last check, and the models last listed: they stay while the CLI fails for another reason than its login. */
export type CatalogState = {
	readonly checking: boolean;
	readonly check: AgyCheck;
	readonly models: readonly AgyModel[];
	readonly refreshedAt: ModelsRefreshedAt;
};

/** The state before the first check. */
export const INITIAL_STATE: CatalogState = {
	checking: true,
	check: { available: false, loggedIn: false, listed: false, models: [] },
	models: [],
	refreshedAt: { kind: "none" },
};

/** The state after `check`, given the one before. */
export function nextCatalogState(before: CatalogState, check: AgyCheck): CatalogState {
	if (check.listed) {
		return { checking: false, check, models: check.models, refreshedAt: { kind: "refreshed", at: epochNow() } };
	}
	if (!check.available || !check.loggedIn) {
		return { checking: false, check, models: [], refreshedAt: { kind: "none" } };
	}
	const refreshedAt: ModelsRefreshedAt = before.models.length > 0 ? before.refreshedAt : { kind: "never" };
	return { checking: false, check, models: before.models, refreshedAt };
}

function cliStatusView({ checking, check }: CatalogState): AntigravityCliStatus {
	const { available, loggedIn, version, command, account, plan, detail } = check;
	return { checking, available, loggedIn, version, path: command, account, plan, detail };
}

function catalogView({ checking, check, models }: CatalogState): ModelCatalog {
	if (checking || !check.available || !check.loggedIn || models.length > 0) return { kind: "listed" };
	return {
		kind: "failed",
		message: messages.message("catalogFailed"),
		details: check.detail ?? "`agy models` failed",
	};
}

/** Serves the seeded Antigravity provider and its live CLI catalog on `host`. */
export function serveAntigravityProvider(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(AntigravityCatalog, (_params, self) => {
		const state = self.writable<CatalogState>(INITIAL_STATE);
		const schedule = new CheckSchedule();
		let running: Promise<void> | undefined;

		const check = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			try {
				state.set(nextCatalogState(state.value, await checkAgy(process.env, ctx.abortSignal)));
			} finally {
				schedule.dueIn(state.value.check.listed ? REFRESH_MS : RETRY_MS);
			}
		};
		const runCheck = (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			running ??= check(ctx).finally(() => {
				running = undefined;
			});
			return running;
		};

		self.onLive((ctx) => {
			schedule.dueIn(0);
			return schedule.run(() => runCheck(ctx).catch(() => {}), ctx);
		});

		return {
			rows: modelRows(
				self,
				self.derive([state], ([now]) => now.models.map((model) => modelInfo(agyModelDefinition(model)))),
			),
			catalog: self.derive([state], ([now]) => catalogView(now)),
			refreshedAt: self.derive([state], ([now]) => now.refreshedAt),
			cliStatus: self.derive([state], ([now]) => cliStatusView(now)),
			command: async () => state.value.check.command ?? null,
			definition: async ({ model }) => {
				const found = state.value.models.find((candidate) => candidate.id === model);
				return found === undefined ? null : modelDefinition(agyModelDefinition(found));
			},
			refresh: async (_args, ctx) => {
				await runCheck(ctx);
				const { available, loggedIn, listed, detail } = state.value.check;
				if (available && loggedIn && !listed) throw new Error(detail ?? "`agy models` failed");
				return null;
			},
		};
	});

	thingServer(host, AntigravityProviderKind, {
		values: [PromptCacheValue],
		implement: ({ thing, self }) => {
			const offered = self.get(AntigravityCatalog, {});
			const promptCache = PromptCacheValue.at(self, thing);
			return {
				info: self.derive([offered.cliStatus, offered.catalog], ([status, catalog]): ModelProviderInfo => ({
					providerType: ANTIGRAVITY_PROVIDER_ID as ProviderTypeId,
					providerName: ANTIGRAVITY_PROVIDER_NAME,
					method: "oauth",
					status: status.available && status.loggedIn ? "signedIn" : "signInAgain",
					catalog,
				})),
				cliStatus: offered.cliStatus,
				models: self.list("models", offered.rows).value,
				authorize: async (_args, ctx) => {
					const { checking, available, loggedIn } = offered.cliStatus.value;
					if (!available || !loggedIn) {
						const why = checking ? "checking" : available ? "signInAgain" : "installInstructions";
						throw invalid("args", "michalvavra.antigravity-provider: Antigravity is not ready", {
							message: messages.message(why),
						});
					}
					const command = await offered.command({}, ctx);
					const env: Record<string, string> = {};
					if (typeof command === "string") env[ANTIGRAVITY_COMMAND_ENV] = command;
					return {
						auth: { apiKey: "external-process" },
						env,
						source: "Antigravity CLI",
					};
				},
				signInAgain: async () => {
					throw invalid("args", "michalvavra.antigravity-provider: Antigravity manages its own login", {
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

/** The Antigravity model definitions served to Roam's model pickers and session workers. */
export const ANTIGRAVITY_MODEL_DEFINITIONS: ModelDefinitionSource = {
	kind: AntigravityProviderKind.name,
	definition: async (_thing, model, ctx) => {
		const offered = await ctx.get(AntigravityCatalog, {});
		return ((await offered.definition({ model }, ctx)) ?? undefined) as
			| ReturnType<typeof modelDefinition>
			| undefined;
	},
};
