// The Claude Code provider's server facet: the live catalog, the seeded provider, its model definitions, and Claude's
// subscription for the usage plugin.
//
// The provider thing has its info, models and prompt cache settings, and `authorize`, which gives a session's worker
// what it needs. The CLI owns the credential, so a worker gets only which installation to run.

import {
	defineFacet,
	type FacetHost,
	invalid,
	type JsonValue,
	type MessageData,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelProviderInfo,
	PromptCache,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	type ModelDefinitionSource,
	ModelDefinitions,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { SubscriptionSources } from "../usage/sources.ts";
import { ClaudeCatalog, serveClaudeCatalog } from "./claude-catalog.ts";
import { claudeWorkerEnvironment } from "./claude-environment.ts";
import { CLAUDE_USAGE_SOURCE } from "./claude-usage.ts";
import { cliStatusHint } from "./cli-status-hint.ts";
import { type ClaudeCodeCliStatus, ClaudeCodeProviderKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { CLAUDE_CODE_PROVIDER_ID, CLAUDE_CODE_PROVIDER_NAME } from "./own.ts";
import { claudeCodeProviderPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	serveClaudeCatalog(host);
	serveClaudeProvider(host);
	self.contribute(ModelDefinitions, [CLAUDE_MODEL_DEFINITIONS]);
	self.contribute(SubscriptionSources, [CLAUDE_USAGE_SOURCE]);
});

/** pi-ai's id of the provider, as Pi Roam's type for it: the id is made here. */
const PROVIDER_TYPE = CLAUDE_CODE_PROVIDER_ID as ProviderTypeId;

/** The provider's prompt cache settings, stored with its thing: every model provider has them. */
const PromptCacheValue = claudeCodeProviderPlugin.thingValue(ClaudeCodeProviderKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** Why a request can't be made while the CLI is as `status` says. */
function notReadyMessage(status: ClaudeCodeCliStatus): string | MessageData {
	if (status.checking) return messages.message("checking");
	const hint = cliStatusHint(status);
	return hint === undefined ? (status.detail ?? messages.message("statusUnreadable")) : messages.message(hint);
}

/** Serves the seeded Claude Code provider on `host`. */
function serveClaudeProvider(host: FacetHost<PiRoamPrincipal>): void {
	thingServer(host, ClaudeCodeProviderKind, {
		values: [PromptCacheValue],
		implement: ({ thing, self }) => {
			const offered = self.get(ClaudeCatalog, {});
			const promptCache = PromptCacheValue.at(self, thing);
			return {
				info: self.derive([offered.cliStatus, offered.catalog], ([status, catalog]): ModelProviderInfo => ({
					providerType: PROVIDER_TYPE,
					providerName: CLAUDE_CODE_PROVIDER_NAME,
					method: status.subscription ? "oauth" : "api_key",
					status: status.loggedIn ? "signedIn" : "signInAgain",
					catalog,
				})),
				cliStatus: offered.cliStatus,
				models: self.list("models", offered.rows).value,
				authorize: async () => {
					const status = offered.cliStatus.value;
					if (!status.loggedIn) {
						throw invalid("args", "michalvavra.claude-code-provider: Claude Code is not ready", {
							message: notReadyMessage(status),
						});
					}
					return {
						// No secret: Pi asks for a key, and Claude Code has its own login.
						auth: { apiKey: "external-process" },
						env: claudeWorkerEnvironment(process.env),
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

/** Where pickers and session workers get the kind's model definitions. */
export const CLAUDE_MODEL_DEFINITIONS: ModelDefinitionSource = {
	kind: ClaudeCodeProviderKind.name,
	definition: async (_thing, model, ctx) => {
		const offered = await ctx.get(ClaudeCatalog, {});
		// Plain JSON: `modelDefinition` made it so (`unknown` in the member's schema).
		return ((await offered.definition({ model }, ctx)) ?? undefined) as JsonValue | undefined;
	},
};
