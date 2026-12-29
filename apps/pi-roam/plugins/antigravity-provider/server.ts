// The Antigravity provider's server facet: its seeded kind, live CLI catalog, and model definitions.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ModelDefinitions } from "@earendil-works/pi-roam/v1/server/providers";
import { SubscriptionSources } from "../usage/sources.ts";
import { readAgyUsage } from "./antigravity/agy-usage.ts";
import { ANTIGRAVITY_MODEL_DEFINITIONS, serveAntigravityProvider } from "./antigravity-catalog.server.ts";

export default defineFacet((host, self) => {
	serveAntigravityProvider(host);
	self.contribute(ModelDefinitions, [ANTIGRAVITY_MODEL_DEFINITIONS]);
	self.contribute(SubscriptionSources, [
		{
			id: "antigravity",
			title: "Antigravity",
			manageUrl: "https://one.google.com/settings",
			billing: "subscription",
			read: (ctx) => readAgyUsage(process.env, ctx.abortSignal),
		},
	]);
});
