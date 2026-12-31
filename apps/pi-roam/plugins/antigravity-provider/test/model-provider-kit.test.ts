// The seeded provider against `ModelProvider`'s contract test kit: what every model provider kind keeps. A whole server,
// because the kit holds the provider as a person, a reader, an outsider and an agent; its CLI is a stand-in.

import "../../../shared/test-home.ts";
import { BACKGROUND_CONTEXT as context, sessionOf, until } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { modelProviderCases, person, within } from "@earendil-works/pi-roam/v1/testing";
import { AntigravityProviderKind } from "../contract.ts";
import { providerServer } from "./provider-server.ts";

modelProviderCases(AntigravityProviderKind.name, async (t) => {
	const { server, store, maker, provider } = await providerServer(t);
	const by = { kind: "person", person: maker.person } as const;
	const session = { kind: SessionWorkspace.name, workspace: store.pi, name: "Kit", input: {}, by };
	const workspace = sessionOf(await store.makeWorkspace(session, context));
	// Held until the server closes, as a page holds it: the first check has to be over, and its result stay.
	const held = await server.host.get(
		AntigravityProviderKind.contract,
		{ workspace: store.pi, thing: provider },
		context,
	);
	await until(held.cliStatus, ({ checking }) => !checking, within("the first check", context));
	return {
		host: server.host,
		Kind: AntigravityProviderKind,
		workspace,
		provider,
		maker,
		reader: await person(server, { name: "Bob", in: [store.pi], role: "viewer" }, context),
		outsider: await person(server, { name: "Carl" }, context),
		agent: { kind: "worker", session: workspace },
	};
});
