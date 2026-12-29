// The Claude Code provider's server facet: its seeded kind, live CLI catalog, and model definitions.

import "./claude-code-runtime.server.ts";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ModelDefinitions } from "@earendil-works/pi-roam/v1/server/providers";
import { SubscriptionSources } from "../usage/sources.ts";
import { CLAUDE_CODE_MODEL_DEFINITIONS, serveClaudeCodeProvider } from "./claude-code-catalog.server.ts";
import { readClaudeUsage } from "./claude-usage.ts";

export default defineFacet((host, self) => {
	serveClaudeCodeProvider(host);
	self.contribute(ModelDefinitions, [CLAUDE_CODE_MODEL_DEFINITIONS]);
	self.contribute(SubscriptionSources, [
		{
			id: "claude-code",
			title: "Claude Code",
			manageUrl: "https://claude.ai/settings/usage",
			billing: "subscription",
			read: (ctx) => readClaudeUsage(process.env, ctx.abortSignal),
		},
	]);
});
