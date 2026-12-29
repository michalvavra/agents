// The provider on a real server beside the things layer, over the fake CLI: Pi Roam's own cases for every model
// provider, and what is this one's: its definitions, what a worker gets, and a refresh nobody's leaving stops.

import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, watch } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	defineFacet,
	PluginError,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	kindServer,
	modelProviderCases,
	refused,
	serveConfigFiles,
	standInConfig,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { CLAUDE_MODEL_DEFINITIONS } from "../claude-provider.ts";
import { ClaudeCodeProviderKind } from "../contract.ts";
import { messages } from "../messages.ts";
import { claudeCodeProviderPlugin } from "../plugin.ts";
import claudeServer from "../server.ts";
import { fakeClaudeCommand, setTestEnvironment, testFolder } from "./claude-fixture.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SESSION = ids.session("s1");

/** Why the fake CLI's failing discovery failed. */
const WHY = "Claude Code model discovery failed: network down";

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

/** The provider on a server whose Claude Code is the fake one with `env`, its cache in `folder`. */
async function claudeProviderServer(t: TestContext, env: Record<string, string> = {}, kept?: string) {
	const folder = kept ?? (await testFolder(t));
	const command = await fakeClaudeCommand(folder);
	setTestEnvironment(t, { PI_CLAUDE_CODE_COMMAND: command, ...env });
	const server = await kindServer(
		{ name: claudeCodeProviderPlugin.name, root: ROOT, server: claudeServer },
		ClaudeCodeProviderKind,
		context,
		[cacheFolderServer(folder)],
	);
	t.after(() => server.close());
	const maker = await server.person("Ann");
	const provider = await server.thingIn(server.pi, "Claude Code");
	await server.role(server.pi, provider, { kind: "person", person: maker.person }, "admin");
	return { ...server, folder, command, maker, provider };
}

/** Waits until file `path` exists. */
async function fileMade(path: string): Promise<void> {
	const watcher = watch(dirname(path));
	try {
		while (!existsSync(path)) await once(watcher, "change");
	} finally {
		watcher.close();
	}
}

type ProviderServer = Awaited<ReturnType<typeof claudeProviderServer>>;

/** Waits until the first refresh ended with the models listed. */
function firstRefresh({ holding, maker, pi, provider }: ProviderServer): Promise<unknown> {
	return holding(maker, pi, provider, (ref, ctx) =>
		until(ref.modelsRefreshedAt!, ({ kind }) => kind === "refreshed", within("the first refresh", ctx)),
	);
}

modelProviderCases("Claude Code", async (t) => {
	const server = await claudeProviderServer(t);
	await firstRefresh(server);
	const { host, maker, provider } = server;
	// The provider lives above the session's place, as the seeded one does above every session.
	return {
		host,
		Kind: ClaudeCodeProviderKind,
		workspace: await server.workspace(SESSION),
		provider,
		maker,
		reader: await server.person("Bea"),
		outsider: await server.person("Cleo", await server.workspace(ids.session("elsewhere"))),
		agent: { kind: "worker", session: SESSION },
	};
});

describe("the Claude Code provider", () => {
	it("offers the discovered models, with definitions a worker can use", async (t) => {
		// Without its feature flags, the fake CLI lists the public models only, whatever this machine sets.
		const server = await claudeProviderServer(t, { DISABLE_TELEMETRY: "1" });
		await firstRefresh(server);
		const { holding, maker, pi, provider, host } = server;
		await holding(maker, pi, provider, async (ref, ctx) => {
			const { rows } = await until(ref.models!, (list) => list.rows.length > 0, within("the models", ctx));
			assert.deepEqual(
				rows.map(({ model, name }) => [model, name]),
				[
					["claude-opus-5-5", "Claude Opus 5.5"],
					["claude-opus-5-6", "Claude Opus 5.6"],
					["claude-sonnet-5", "Claude Sonnet 5"],
				],
			);
		});
		await host.root(async (ctx) => {
			const opus = await CLAUDE_MODEL_DEFINITIONS.definition(provider, ids.model("claude-opus-5-5"), ctx);
			const { claudeCodeRoute, ...definition } = opus as Record<string, unknown>;
			assert.deepEqual(claudeCodeRoute, {
				route: "default",
				nativeToolChanges: true,
				adaptiveThinking: false,
				disabledThinking: false,
			});
			assert.equal("promptCache" in definition, false, "D1: nothing for Pi to keep warm");
			assert.equal(await CLAUDE_MODEL_DEFINITIONS.definition(provider, ids.model("none"), ctx), undefined);
		}, context);
	});

	it("gives a worker which installation to run, and no credential", async (t) => {
		const server = await claudeProviderServer(t, { ANTHROPIC_API_KEY: "pi-test-dummy" });
		await firstRefresh(server);
		const workspace = await server.workspace(SESSION);
		const agent = { kind: "worker", session: SESSION } as const;
		await server.holding(agent, workspace, server.provider, async (ref, ctx) => {
			assert.deepEqual(await ref.authorize!({}, ctx), {
				auth: { apiKey: "external-process" },
				env: { PI_CLAUDE_CODE_COMMAND: server.command },
				source: "Claude Code CLI",
			});
		});
	});

	for (const [rule, env, key] of [
		["says how to install a missing CLI", { PI_CLAUDE_CODE_COMMAND: "/nowhere/claude" }, "installInstructions"],
		["says how to log in to a logged-out one", { FAKE_STATUS: '{"loggedIn":false}' }, "loginInstructions"],
	] as const) {
		it(`refuses a request and ${rule}`, async (t) => {
			const server = await claudeProviderServer(t, env);
			const workspace = await server.workspace(SESSION);
			await server.holding({ kind: "worker", session: SESSION }, workspace, server.provider, async (ref, ctx) => {
				await until(ref.cliStatus!, ({ checking }) => !checking, within("the first check", ctx));
				await refused(ref.authorize!({}, ctx), "invalid", key);
				// `none` would hide Refresh models, which these instructions end with.
				assert.deepEqual(ref.modelsRefreshedAt!.value, { kind: "never" });
			});
		});
	}

	it("finishes a refresh its caller left, for whoever else waits (D3)", async (t) => {
		const server = await claudeProviderServer(t);
		await firstRefresh(server);
		const { holding, maker, pi, provider, folder } = server;
		const gate = join(folder, "gate");
		setTestEnvironment(t, { FAKE_GATE: gate });
		await holding(maker, pi, provider, async (ref, ctx) => {
			const before = ref.modelsRefreshedAt!.value;
			const leaving = new AbortController();
			const left = ref.refreshModels!({}, withAbortSignal(leaving.signal, ctx));
			const stayed = ref.refreshModels!({}, ctx);
			// Both joined a refresh whose discovery is under way.
			await fileMade(`${gate}.waiting`);
			leaving.abort(new Error("the caller left"));
			await assert.rejects(left);
			assert.deepEqual(ref.modelsRefreshedAt!.value, before, "still under way");
			const held = ref.models!.value.rows.length;
			assert.ok(held > 0, "the models stay during the refresh (D2)");
			await writeFile(gate, "");
			await stayed;
			await until(
				ref.modelsRefreshedAt!,
				(now) => now.kind === "refreshed" && before.kind === "refreshed" && now.at > before.at,
				within("the refresh's time", ctx),
			);
			assert.equal(ref.cliStatus!.value.detail, undefined);
		});
	});

	it("keeps the models when a refresh fails, and says why (D2)", async (t) => {
		const server = await claudeProviderServer(t);
		await firstRefresh(server);
		setTestEnvironment(t, { FAKE_DISCOVERY: "fail" });
		await server.holding(server.maker, server.pi, server.provider, async (ref, ctx) => {
			const before = await until(ref.models!, ({ rows }) => rows.length > 0, within("the models", ctx));
			await assert.rejects(ref.refreshModels!({}, ctx), (error: Error) => {
				assert.ok(error instanceof PluginError);
				assert.deepEqual(error.details, { message: messages.message("refreshFailed"), details: WHY });
				return true;
			});
			const { detail } = await until(ref.cliStatus!, (now) => now.detail !== undefined, within("the detail", ctx));
			assert.equal(detail, WHY);
			assert.deepEqual(ref.models!.value.rows, before.rows);
			assert.equal(ref.info!.value.status, "signedIn");
		});
	});

	it("starts with the list it had, ready for a turn, while the first check runs", async (t) => {
		const before = await claudeProviderServer(t, { DISABLE_TELEMETRY: "1" });
		await firstRefresh(before);
		const read = (server: ProviderServer) =>
			server.holding(server.maker, server.pi, server.provider, async (ref) => ({
				models: ref.models!.value.rows,
				refreshedAt: ref.modelsRefreshedAt!.value,
				status: ref.cliStatus!.value,
			}));
		const listed = await read(before);
		await before.close();

		setTestEnvironment(t, { FAKE_GATE: join(before.folder, "never") });
		const after = await claudeProviderServer(t, {}, before.folder);
		const restored = await read(after);
		assert.deepEqual(restored.models, listed.models);
		assert.deepEqual(restored.refreshedAt, listed.refreshedAt);
		const { loggedIn, subscription, plan } = restored.status;
		assert.deepEqual([loggedIn, subscription, plan], [true, true, "Max"]);
		const workspace = await after.workspace(SESSION);
		const agent = { kind: "worker", session: SESSION } as const;
		await after.holding(agent, workspace, after.provider, async (ref, ctx) => {
			assert.ok(await ref.authorize!({}, ctx));
		});
	});

	for (const [rule, env] of [
		["a logout", { FAKE_STATUS: '{"loggedIn":false}' }],
		["a missing CLI", { PI_CLAUDE_CODE_COMMAND: "/nowhere/claude" }],
	] as const) {
		it(`forgets the saved list with ${rule}`, async (t) => {
			const status = JSON.stringify({ loggedIn: true, email: "ann@example.com" });
			const server = await claudeProviderServer(t, { FAKE_STATUS: status });
			await firstRefresh(server);
			const file = join(server.folder, "michalvavra.claude-code-provider", "catalog.json");
			assert.doesNotMatch(await readFile(file, "utf8"), /ann@example\.com/u, "no account in it");
			setTestEnvironment(t, env);
			await server.holding(server.maker, server.pi, server.provider, async (ref, ctx) => {
				await ref.refreshModels!({}, ctx).catch(() => {});
				await until(ref.models!, ({ rows }) => rows.length === 0, within("no models", ctx));
			});
			assert.equal(existsSync(file), false);
		});
	}
});
