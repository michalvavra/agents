// The Antigravity provider's server facet: its seeded kind, with its members over the live catalog and the authorization of
// requests; the catalog of its CLI with the model definitions; and the subscription's usage for Provider stats. The CLI
// owns the credential, so a session worker gets only the CLI's path.

import { defineFacet, type FacetHost, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { DEFAULT_PROMPT_CACHE, type ModelProviderInfo, PromptCache } from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelDefinitions, setPromptCache } from "@earendil-works/pi-roam/v1/server/providers";
import { SubscriptionSources } from "../usage/sources.ts";
import { AGY_LIMIT_GROUPS, readAgyUsage } from "./agy-usage.ts";
import { ANTIGRAVITY_MODEL_DEFINITIONS, AntigravityCatalog, serveAntigravityCatalog } from "./antigravity-catalog.ts";
import { type AntigravityCliStatus, AntigravityProviderKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { ANTIGRAVITY_COMMAND_ENV, ANTIGRAVITY_PROVIDER_ID, ANTIGRAVITY_PROVIDER_NAME } from "./own.ts";
import { antigravityProviderPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	serveAntigravityCatalog(host);
	serveAntigravityProvider(host);
	self.contribute(ModelDefinitions, [ANTIGRAVITY_MODEL_DEFINITIONS]);
	self.contribute(SubscriptionSources, [
		{
			// The provider id the sessions' answers name: it joins the limits to them.
			id: ANTIGRAVITY_PROVIDER_ID,
			title: ANTIGRAVITY_PROVIDER_NAME,
			manageUrl: "https://one.google.com/settings",
			billing: "subscription",
			providerKind: AntigravityProviderKind.name,
			limitGroups: AGY_LIMIT_GROUPS,
			read: (ctx) => readAgyUsage(process.env, ctx.abortSignal),
		},
	]);
});

/** The provider's prompt cache settings: every model provider has them, though agy does its caching itself. */
const PromptCacheValue = antigravityProviderPlugin.thingValue(AntigravityProviderKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** Refuses a request while agy can't answer one, saying what to do about it. */
function requireReadyCli({ checking, available, loggedIn, detail }: AntigravityCliStatus): void {
	if (available && loggedIn) return;
	const login = detail === undefined ? "signInAgain" : "catalogFailed";
	const why = checking ? "checking" : available ? login : "installInstructions";
	throw invalid("args", "michalvavra.antigravity-provider: Antigravity is not ready", {
		message: messages.message(why),
	});
}

/** Serves the seeded Antigravity provider on `host`. */
function serveAntigravityProvider(host: FacetHost<PiRoamPrincipal>): void {
	thingServer(host, AntigravityProviderKind, {
		values: [PromptCacheValue],
		implement: ({ thing, self }) => {
			const offered = self.get(AntigravityCatalog, {});
			const promptCache = PromptCacheValue.at(self, thing);
			return {
				info: self.derive(
					[offered.cliStatus, offered.catalog],
					([{ available, loggedIn }, catalog]): ModelProviderInfo => ({
						providerType: ANTIGRAVITY_PROVIDER_ID,
						providerName: ANTIGRAVITY_PROVIDER_NAME,
						method: "oauth",
						status: available && loggedIn ? "signedIn" : "signInAgain",
						catalog,
					}),
				),
				cliStatus: offered.cliStatus,
				// Read whole: a model list shows every model of its provider.
				models: self.list("models", offered.rows).value,
				authorize: async (_args, ctx) => {
					requireReadyCli(offered.cliStatus.value);
					const command = await offered.command({}, ctx);
					const env: Record<string, string> =
						typeof command === "string" ? { [ANTIGRAVITY_COMMAND_ENV]: command } : {};
					return {
						// pi-ai asks for some key; agy signs its requests itself.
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
