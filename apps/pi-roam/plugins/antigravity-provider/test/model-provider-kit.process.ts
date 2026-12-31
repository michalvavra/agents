// The provider against `ModelProvider`'s contract test kit: what every model provider kind keeps. On a real server beside
// the things layer, without session workers: the kit asks as a person, a reader, an outsider and an agent, and starts
// none. Its CLI is a stand-in.

import "../../../shared/test-home.ts";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, defineFacet, until } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	kindServer,
	modelProviderCases,
	serveConfigFiles,
	standInConfig,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { AntigravityProviderKind } from "../contract.ts";
import { antigravityProviderPlugin } from "../plugin.ts";
import antigravityServer from "../server.ts";
import { caseFolder, FAKE_AGY } from "./agy-test-run.ts";
import { setCaseEnv } from "./provider-server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SESSION = ids.session("s1");

/** The kind server's own `pi.server`, as far as its kinds read it, with a cache folder, which the kit's has none of. */
function cacheFolderServer(cacheDir: string) {
	return {
		// The base's name: the kit leaves its own out for it.
		name: "pi.server",
		facet: defineFacet((host) => {
			serveConfigFiles(host);
			const runtime = {
				machine: { user: "ann", hostname: "test" },
				home: "/",
				config: standInConfig(),
				modelCatalogOrigin: null,
				runner: async () => undefined,
				cacheDir,
			};
			// The rest is for a whole server.
			host.serve(ServerRuntime, { compose: () => runtime as unknown as ServerRuntime });
		}),
	};
}

modelProviderCases(AntigravityProviderKind.name, async (t) => {
	setCaseEnv(t, { PI_ANTIGRAVITY_COMMAND: FAKE_AGY, FAKE_AGY: "" });
	const server = await kindServer(
		{ name: antigravityProviderPlugin.name, root: ROOT, server: antigravityServer },
		AntigravityProviderKind,
		context,
		[cacheFolderServer(caseFolder(t))],
	);
	t.after(() => server.close());
	const { host, pi } = server;
	const maker = await server.person("Ann");
	const provider = await server.thingIn(pi, "Antigravity");
	await server.role(pi, provider, { kind: "person", person: maker.person }, "admin");
	await server.holding(maker, pi, provider, (ref, ctx) =>
		until(ref.cliStatus!, ({ checking }) => !checking, within("the first check", ctx)),
	);
	// The provider lives above the session's place, as the seeded one does above every session.
	return {
		host,
		Kind: AntigravityProviderKind,
		workspace: await server.workspace(SESSION),
		provider,
		maker,
		reader: await server.person("Bea"),
		outsider: await server.person("Cleo", await server.workspace(ids.session("elsewhere"))),
		agent: { kind: "worker", session: SESSION },
	};
});
