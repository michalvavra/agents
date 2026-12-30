// The Antigravity provider's kind on the server: its members over the live catalog, and the authorization of requests.
// The CLI owns the credential, so a session worker gets only the CLI's path.

import { type FacetHost, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { DEFAULT_PROMPT_CACHE, type ModelProviderInfo, PromptCache } from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { setPromptCache } from "@earendil-works/pi-roam/v1/server/providers";
import { AntigravityCatalog } from "./antigravity-catalog.ts";
import { type AntigravityCliStatus, AntigravityProviderKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { ANTIGRAVITY_COMMAND_ENV, ANTIGRAVITY_PROVIDER_ID, ANTIGRAVITY_PROVIDER_NAME } from "./own.ts";
import { antigravityProviderPlugin } from "./plugin.ts";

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
export function serveAntigravityProvider(host: FacetHost<PiRoamPrincipal>): void {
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
