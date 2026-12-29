// The Claude Code provider on a session worker: the original stream-json transport and warm-process cleanup.

import "./claude-code-runtime.worker.ts";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { registerSessionResourceCleanup } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { closeClaudeProcesses } from "./claude-code/claude-code-cli.ts";
import { createClaudeCodeProvider } from "./claude-code/claude-code-provider-factory.ts";
import { ClaudeCodeProviderKind } from "./contract.ts";
import { claudeCodeProviderPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	thingHarness(self, ClaudeCodeProviderKind);
	self.contribute(ModelProviderCode, [
		{ kind: ClaudeCodeProviderKind.name, load: async () => createClaudeCodeProvider() },
	]);
	contribute(host, claudeCodeProviderPlugin.id("process-cleanup"), (object) => {
		object.open(
			async () => {
				const unregister = registerSessionResourceCleanup((sessionId) => {
					void closeClaudeProcesses(sessionId);
				});
				return { unregister };
			},
			({ unregister }) => {
				unregister();
				return closeClaudeProcesses();
			},
		);
	});
});
