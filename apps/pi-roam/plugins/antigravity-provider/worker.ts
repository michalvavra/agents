// The Antigravity provider on a session worker: the `agy acp` transport and cleanup of its live processes.

import { type Api, contribute, defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { createProvider, registerSessionResourceCleanup } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { agyAdapter } from "./antigravity/agy-adapter.ts";
import { closeAllSessions, closeSession } from "./antigravity/bridged-stream.ts";
import { createAcpProvider } from "./antigravity/stream.ts";
import { AntigravityProviderKind } from "./contract.ts";
import { ANTIGRAVITY_API_ID, ANTIGRAVITY_PROVIDER_ID, ANTIGRAVITY_PROVIDER_NAME } from "./own.ts";
import { antigravityProviderPlugin } from "./plugin.ts";

/** The pi-ai provider a session worker streams through. */
function createAntigravityProvider(): Provider {
	const { stream } = createAcpProvider(agyAdapter);
	return createProvider({
		id: ANTIGRAVITY_PROVIDER_ID,
		name: ANTIGRAVITY_PROVIDER_NAME,
		auth: { apiKey: { name: ANTIGRAVITY_PROVIDER_NAME, resolve: async () => ({ auth: {} }) } },
		models: [],
		api: { [ANTIGRAVITY_API_ID as Api]: { stream, streamSimple: stream } },
	});
}

export default defineFacet((host, self) => {
	thingHarness(self, AntigravityProviderKind);
	self.contribute(ModelProviderCode, [
		{ kind: AntigravityProviderKind.name, load: async () => createAntigravityProvider() },
	]);
	contribute(host, antigravityProviderPlugin.id("process-cleanup"), (object) => {
		object.open(
			async () => {
				const unregister = registerSessionResourceCleanup((sessionId) => {
					void (sessionId === undefined ? closeAllSessions() : closeSession(sessionId));
				});
				return { unregister };
			},
			({ unregister }) => {
				unregister();
				return closeAllSessions();
			},
		);
	});
});
