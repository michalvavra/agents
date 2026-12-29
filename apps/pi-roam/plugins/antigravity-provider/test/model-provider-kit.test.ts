// The seeded provider against `ModelProvider`'s contract test kit: what every model provider kind keeps. A whole server,
// because the kit holds the provider as a person, a reader, an outsider and an agent; its CLI is a stand-in. The server
// loads a copy of this repository with this plugin alone: a plugin that imports from its repository isn't loaded without
// it, and whether the other plugins start is no matter of these cases.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf, until } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { modelProviderCases, owner, person, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { type AntigravityProviderId, AntigravityProviderKind } from "../contract.ts";
import { ANTIGRAVITY_COMMAND_ENV } from "../own.ts";
import { FAKE_AGY } from "./agy-test-run.ts";

const PACKAGE = fileURLToPath(new URL("../../..", import.meta.url));

/** A new folder with this plugin, the only one declared, and what it imports from. */
function copyPluginRepository(): string {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-kit-"));
	for (const part of ["shared", "plugins/usage", "plugins/antigravity-provider"]) {
		fs.cpSync(path.join(PACKAGE, part), path.join(folder, part), {
			recursive: true,
			filter: (source) => path.basename(source) !== "test",
		});
	}
	const manifest = JSON.parse(fs.readFileSync(path.join(PACKAGE, "package.json"), "utf8")) as object;
	const chord = { plugins: ["plugins/antigravity-provider"] };
	fs.writeFileSync(path.join(folder, "package.json"), JSON.stringify({ ...manifest, chord }));
	return folder;
}

const repository = copyPluginRepository();
after(() => fs.rmSync(repository, { recursive: true, force: true }));

// The server runs in this process and finds the CLI in its environment.
process.env[ANTIGRAVITY_COMMAND_ENV] = FAKE_AGY;

modelProviderCases(AntigravityProviderKind.name, async (t) => {
	const server = await testServer({ plugins: [repository] }, context);
	const maker = await owner(server, context);
	const store = await thingsStore(server.host, context);
	const seeded = (await store.placesIn(store.pi, context)).find(({ kind }) => kind === AntigravityProviderKind.name);
	if (seeded === undefined) throw new Error("the provider isn't seeded");
	// The row's kind says which kind's id it is.
	const provider = seeded.thing as AntigravityProviderId;
	const by = { kind: "person", person: maker.person } as const;
	const session = { kind: SessionWorkspace.name, workspace: store.pi, name: "Kit", input: {}, by };
	const workspace = sessionOf(await store.makeWorkspace(session, context));

	// Held for the case, as a page holds it: the first check has to be over, and its result stay.
	const held = await server.host.get(
		AntigravityProviderKind.contract,
		{ workspace: store.pi, thing: provider },
		context,
	);
	t.after(async () => {
		await held.release();
		await server.close(context);
	});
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
