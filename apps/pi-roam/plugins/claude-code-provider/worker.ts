// The Claude Code provider on a session's worker: the stream-json transport, over one pool of Claude Code processes that
// ends with this facet.

import { pluginFile } from "@earendil-works/chord/plugins";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { registerSessionResourceCleanup } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { ClaudeProcessPool } from "./claude-process-pool.ts";
import { createClaudeStreamProvider } from "./claude-stream.ts";
import { ClaudeCodeProviderKind } from "./contract.ts";
import { claudeCodeProviderPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	thingHarness(self, ClaudeCodeProviderKind);
	// A pool starts nothing until its first turn, so the facet may make it; the object below ends what it started.
	const pool = new ClaudeProcessPool(pluginFile("inert-mcp.mjs"));
	// The facet's own entry, not the object's: an apply swaps it for the new code's at once. The object's would be gone
	// while the object restarts, and Pi ends a turn it asks again in that moment for good: "Model not available".
	self.contribute(ModelProviderCode, [
		{ kind: ClaudeCodeProviderKind.name, load: async () => createClaudeStreamProvider(pool) },
	]);
	contribute(host, claudeCodeProviderPlugin.id("transport"), (object) => {
		// Its first step, which waits for nothing: only what is open is closed, and turns may come from now on.
		object.open(
			async () =>
				registerSessionResourceCleanup((sessionId) => {
					// Never rejects: the pool reports what it couldn't clean up.
					void pool.closeSessions(sessionId);
				}),
			async (unregister) => {
				unregister();
				await pool.close();
			},
		);
	});
});
