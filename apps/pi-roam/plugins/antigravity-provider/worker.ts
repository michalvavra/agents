// The Antigravity provider on a session worker: the `agy acp` transport, and its processes for as long as this facet
// lives.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { registerSessionResourceCleanup } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { AgySessions } from "./agy-sessions.ts";
import { createAntigravityProvider } from "./agy-stream.ts";
import { AntigravityProviderKind } from "./contract.ts";
import { antigravityProviderPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	thingHarness(self, AntigravityProviderKind);
	contribute(host, antigravityProviderPlugin.id("agy-sessions"), (part) => {
		const sessions = part.open(
			async () => new AgySessions(),
			(opened) => opened.close(),
		);
		// pi-ai's own list outlives the plugin's code, so the entry goes with the facet. Closing never rejects.
		part.open(
			async () =>
				registerSessionResourceCleanup((sessionId) => {
					void (sessionId === undefined ? sessions.value.closeAll() : sessions.value.closeConversation(sessionId));
				}),
			(unregister) => unregister(),
		);
		part.contribute(ModelProviderCode, [
			{ kind: AntigravityProviderKind.name, load: async () => createAntigravityProvider(sessions.value) },
		]);
	});
});
