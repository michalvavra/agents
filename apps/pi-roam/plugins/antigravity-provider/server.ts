// The Antigravity provider's server facet: its seeded kind, the live catalog of its CLI with the model definitions, and
// the subscription's usage for Provider stats.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ModelDefinitions } from "@earendil-works/pi-roam/v1/server/providers";
import { SubscriptionSources } from "../usage/sources.ts";
import { AGY_LIMIT_GROUPS, readAgyUsage } from "./agy-usage.ts";
import { ANTIGRAVITY_MODEL_DEFINITIONS, serveAntigravityCatalog } from "./antigravity-catalog.ts";
import { serveAntigravityProvider } from "./antigravity-provider.ts";
import { AntigravityProviderKind } from "./contract.ts";
import { ANTIGRAVITY_PROVIDER_ID, ANTIGRAVITY_PROVIDER_NAME } from "./own.ts";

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
