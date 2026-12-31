// A test server with real session workers and the seeded provider, for the tests of an apply. It loads a copy of the
// plugin, which a test edits, and whose upstream is a stand-in: a built facet asks Anthropic alone.

import assert from "node:assert/strict";
import { appendFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { type Ctx, BACKGROUND_CONTEXT as context, idOf, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { owner, type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { UNNEEDED_BUILT_INS } from "../../../shared/unneeded-built-ins.ts";
import { ClaudeCodeProviderKind } from "../contract.ts";
import { fakeClaudeCommand, setTestEnvironment, testFolder } from "./claude-fixture.ts";
import { type AnthropicAnswer, fakeAnthropic, plainAnswer } from "./fake-anthropic.ts";

const PLUGINS = fileURLToPath(new URL("../../", import.meta.url));

/** Longer than Pi waits before it asks again (2 seconds). */
const SLOW_START_MS = 3_000;

/**
 * A test server with a copy of the plugin asking `answer`'s upstream; `apply` edits `files` of the copy and applies them,
 * `slowNextStart` makes that slow, as on a busy machine: whatever is gone meanwhile is gone when Pi asks again.
 */
export async function appliedServer(t: TestContext, answer: AnthropicAnswer = plainAnswer) {
	const folder = await testFolder(t);
	const command = await fakeClaudeCommand(folder);
	setTestEnvironment(t, { PI_CLAUDE_CODE_COMMAND: command, DISABLE_TELEMETRY: "1" });
	const anthropic = await fakeAnthropic(t, answer);
	const repository = join(folder, "repository");
	await mkdir(repository);
	// The usage plugin's contract is part of the build. The plugin isn't loaded: it would read this machine's real usage.
	const chord = { plugins: ["plugins/claude-code-provider"] };
	await writeFile(join(repository, "package.json"), JSON.stringify({ name: "copy", type: "module", chord }));
	await cp(join(PLUGINS, "../shared"), join(repository, "shared"), { recursive: true });
	for (const name of ["claude-code-provider", "usage"]) {
		await cp(join(PLUGINS, name), join(repository, "plugins", name), { recursive: true });
	}
	const copy = (file: string) => join(repository, "plugins/claude-code-provider", file);
	const source = await readFile(copy("claude-process.ts"), "utf8");
	const redirected = source.replace('"https://api.anthropic.com"', JSON.stringify(anthropic.url));
	assert.notEqual(redirected, source, "the copy asks the stand-in");
	await writeFile(copy("claude-process.ts"), redirected);

	const server = await testServer({ plugins: [repository], leaveOut: UNNEEDED_BUILT_INS, idleMs: 60_000 }, context);
	t.after(() => server.close(context));
	/** Makes the worker part of the code applied next start slowly, whatever it does itself. */
	const slowNextStart = async () => {
		const worker = await readFile(copy("worker.ts"), "utf8");
		const slowStep = `object.open(() => new Promise((resolve) => setTimeout(resolve, ${SLOW_START_MS})), () => {});`;
		const slowed = worker.replace(/\t\}\);\n\}\);\n/u, (end) => `\t\t${slowStep}\n${end}`);
		assert.notEqual(slowed, worker, "the new code starts slowly");
		await writeFile(copy("worker.ts"), slowed);
	};
	let edits = 0;
	const apply = async (...files: string[]) => {
		edits += 1;
		for (const file of files) {
			// Something the build keeps: an unused export would leave the plugin as it was.
			await appendFile(copy(file), `\nObject.assign(globalThis, { claudeTestEdit: ${edits} });\n`);
		}
		// It compares the files itself: the server's own notice of an edit can come late on a busy machine.
		const { steps } = await server.apply(context);
		const changed = steps.flatMap(({ hosts }) =>
			hosts.flatMap((host) => (host.kind === "reloaded" ? host.report.plugins.changed : [])),
		);
		assert.ok(changed.length > 0, "the edit was applied");
	};
	return { server, apply, slowNextStart, folder };
}

/** Runs `fn` on a client of the machine's owner. */
export async function asOwner<T>(server: TestServer, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const client = await server.client(await owner(server, context), context);
	try {
		return await client.root(fn, context);
	} finally {
		// An apply waits for the pages that are open.
		await client.close(context);
	}
}

/** The seeded provider: where it lives, and its id. */
export function seededProvider(server: TestServer) {
	return server.host.root(async (ctx) => {
		const one = await ctx.get(OneThing, { kind: ClaudeCodeProviderKind.name });
		const thing = (await until(one.thing, (found) => found !== null, within("the seeded provider", ctx)))!;
		const workspace = await (await ctx.get(Things, {})).pi({}, ctx);
		return { workspace, thing: idOf(ClaudeCodeProviderKind, { thing, kind: ClaudeCodeProviderKind.name })! };
	}, context);
}

/** Fails for anything the server reported, but that the usage plugin isn't there to take Claude's usage. */
export function assertNoFailure({ errors }: TestServer): void {
	const others = errors.filter((error) => !JSON.stringify(error).includes('"registry_undeclared"'));
	assert.deepEqual(others, []);
}
