// The Claude Code provider's server facet: the live catalog, the seeded provider, its model definitions, and Claude's
// subscription for the usage plugin.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ModelDefinitions } from "@earendil-works/pi-roam/v1/server/providers";
import { SubscriptionSources } from "../usage/sources.ts";
import { serveClaudeCatalog } from "./claude-catalog.ts";
import { CLAUDE_MODEL_DEFINITIONS, serveClaudeProvider } from "./claude-provider.ts";
import { CLAUDE_USAGE_SOURCE } from "./claude-usage.ts";

export default defineFacet((host, self) => {
	serveClaudeCatalog(host);
	serveClaudeProvider(host);
	self.contribute(ModelDefinitions, [CLAUDE_MODEL_DEFINITIONS]);
	self.contribute(SubscriptionSources, [CLAUDE_USAGE_SOURCE]);
});
