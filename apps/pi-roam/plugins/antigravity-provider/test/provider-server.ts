// A test server with the seeded provider, its CLI a stand-in. It loads a copy of this repository with this plugin alone,
// which a test may edit: a plugin that imports from its repository isn't loaded without it, and whether the other plugins
// start is no matter of this one's tests.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { type AntigravityProviderId, AntigravityProviderKind } from "../contract.ts";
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
	const server = await testServer({ plugins: [repository] }, context);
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
