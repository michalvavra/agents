// The Claude Code provider on a session's worker: the stream-json transport, over one pool of Claude Code processes that
// opens and closes with the plugin.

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
	contribute(host, claudeCodeProviderPlugin.id("transport"), (object) => {
		const pool = object.open(
			async () => new ClaudeProcessPool(pluginFile("inert-mcp.mjs")),
			(opened) => opened.close(),
		);
		object.open(
			async () =>
				registerSessionResourceCleanup((sessionId) => {
					// Never rejects: the pool reports what it couldn't clean up.
					void pool.value.closeSessions(sessionId);
				}),
			async (unregister) => unregister(),
		);
		object.contribute(ModelProviderCode, [
			{ kind: ClaudeCodeProviderKind.name, load: async () => createClaudeStreamProvider(pool.value) },
		]);
	});
});
