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
	// It starts nothing until the first request, so the facet may make it; the part below ends what it started.
	const sessions = new AgySessions();
	// The facet's own, not the part's: an apply swaps it for the new code's entry at once. The part's would be gone while
	// the part restarts, and a turn asked again in that moment ends for good, as its model isn't there.
	self.contribute(ModelProviderCode, [
		{ kind: AntigravityProviderKind.name, load: async () => createAntigravityProvider(sessions) },
	]);
	contribute(host, antigravityProviderPlugin.id("agy-sessions"), (part) => {
		// The part's first step, and without a wait: what isn't open isn't closed, and requests may come from now on.
		// pi-ai's own list outlives the plugin's code, so the entry goes with the facet. Closing never rejects.
		part.open(
			async () =>
				registerSessionResourceCleanup((sessionId) => {
					void (sessionId === undefined ? sessions.closeAll() : sessions.closeConversation(sessionId));
				}),
			async (unregister) => {
				unregister();
				await sessions.close();
			},
		);
	});
});
