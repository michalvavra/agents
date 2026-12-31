// A test server with the seeded provider, its CLI a stand-in. It loads a copy of this repository with this plugin alone,
// which a test may edit: a plugin that imports from its repository isn't loaded without it, and whether the other plugins
// start is no matter of this one's tests.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf, until } from "@earendil-works/pi-roam/v1";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { UNNEEDED_BUILT_INS } from "../../../shared/unneeded-built-ins.ts";
import { type AntigravityProviderId, AntigravityProviderKind } from "../contract.ts";
import { eventually, FAKE_AGY } from "./agy-test-run.ts";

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

/** Sets environment variables for the case. The server runs in this process, and its workers get a copy at their start. */
export function setCaseEnv(t: TestContext, env: Readonly<Record<string, string>>): void {
	for (const [name, value] of Object.entries(env)) {
		const before = process.env[name];
		process.env[name] = value;
		t.after(() => {
			if (before === undefined) delete process.env[name];
			else process.env[name] = before;
		});
	}
}

/** Starts a server for the case, the stand-in doing `mode`. */
export async function providerServer(t: TestContext, mode = "") {
	setCaseEnv(t, { PI_ANTIGRAVITY_COMMAND: FAKE_AGY, FAKE_AGY: mode });
	const repository = copyPluginRepository();
	const server = await testServer({ plugins: [repository], leaveOut: UNNEEDED_BUILT_INS }, context);
	t.after(async () => {
		await server.close(context);
		fs.rmSync(repository, { recursive: true, force: true });
	});
	const store = await thingsStore(server.host, context);
	const seeded = (await store.placesIn(store.pi, context)).find(({ kind }) => kind === AntigravityProviderKind.name);
	if (seeded === undefined) throw new Error("the provider isn't seeded");
	return {
		server,
		store,
		maker: await owner(server, context),
		// The row's kind says which kind's id it is.
		provider: seeded.thing as AntigravityProviderId,
		/** Changes a file of the plugin's copy, for an apply to take. */
		edit: (file: string, change: (source: string) => string) => {
			const target = path.join(repository, "plugins/antigravity-provider", file);
			const source = fs.readFileSync(target, "utf8");
			const changed = change(source);
			if (changed === source) throw new Error(`nothing to change in ${file}`);
			fs.writeFileSync(target, changed);
		},
	};
}

/** A session on `at`'s server that talks to the stand-in, once its models are listed. */
export async function providerSession({ server, store, maker, provider }: Awaited<ReturnType<typeof providerServer>>) {
	const at = { workspace: store.pi, thing: provider };
	const held = await server.host.get(AntigravityProviderKind.contract, at, context);
	await until(held.cliStatus, ({ checking }) => !checking, within("the first check", context));
	const by = { kind: "person", person: maker.person } as const;
	const input = { model: { provider, model: ids.model("solo"), thinking: "off" }, location: null };
	const made = { kind: SessionWorkspace.name, workspace: store.pi, name: "Turns", input, by };
	const session = sessionOf(await store.makeWorkspace(made, context));
	const control = await server.host.get(SessionControl, { session }, context);
	return {
		send: (text: string) => control.send({ text, requestId: text, author: { ...by, name: maker.name } }, context),
		/** The session's answers, once there are `count`. */
		answers: (count: number): Promise<string[]> =>
			eventually(async () => {
				const { answers } = await control.answer({ entries: 50 }, context);
				return answers.length >= count && answers.map(({ text }) => text);
			}),
	};
}
