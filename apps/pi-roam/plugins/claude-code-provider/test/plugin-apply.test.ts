// The plugin on a whole test server, with real session workers and a client over a link, through an apply of its own
// edit: an open page hears the CLI's new status, and a turn under way still ends with an answer. The server loads a
// copy of the plugin, which the test edits, and whose upstream is a stand-in: a built facet asks Anthropic alone.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { appendFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { UNNEEDED_BUILT_INS } from "../../../shared/unneeded-built-ins.ts";
import { fallbackClaudeModels } from "../claude-models.ts";
import { ClaudeCodeProviderKind } from "../contract.ts";
import { ANTHROPIC_MODELS, fakeClaudeCommand, setTestEnvironment, testFolder } from "./claude-fixture.ts";
import { type AnthropicAnswer, fakeAnthropic, plainAnswer } from "./fake-anthropic.ts";

/** Discovered only: the fallback models lack it. */
const MODEL = "claude-opus-5-6";

const PLUGINS = fileURLToPath(new URL("../../", import.meta.url));

/** Longer than Pi waits before it asks again (2 seconds). */
const SLOW_START_MS = 3_000;

/**
 * A test server with a copy of the plugin asking `answer`'s upstream; `apply` edits `files` of the copy and applies them,
 * `slowNextStart` makes that slow, as on a busy machine: whatever is gone meanwhile is gone when Pi asks again.
 */
async function appliedServer(t: TestContext, answer: AnthropicAnswer = plainAnswer) {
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
async function asOwner<T>(server: TestServer, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const client = await server.client(await owner(server, context), context);
	try {
		return await client.root(fn, context);
	} finally {
		// An apply waits for the pages that are open.
		await client.close(context);
	}
}

/** The seeded provider: where it lives, and its id. */
function seededProvider(server: TestServer) {
	return server.host.root(async (ctx) => {
		const one = await ctx.get(OneThing, { kind: ClaudeCodeProviderKind.name });
		const thing = (await until(one.thing, (found) => found !== null, within("the seeded provider", ctx)))!;
		const workspace = await (await ctx.get(Things, {})).pi({}, ctx);
		return { workspace, thing: idOf(ClaudeCodeProviderKind, { thing, kind: ClaudeCodeProviderKind.name })! };
	}, context);
}

/** A session of the owner's on a model that is no fallback one, once the provider lists it. */
async function claudeSession(server: TestServer): Promise<SessionId> {
	const { workspace, thing } = await seededProvider(server);
	const { person } = await owner(server, context);
	return server.host.root(async (ctx) => {
		const provider = await ctx.get(ClaudeCodeProviderKind.contract, { workspace, thing });
		await until(provider.modelsRefreshedAt, ({ kind }) => kind === "refreshed", within("the models", ctx));
		const model = { provider: thing, model: ids.model(MODEL), thinking: "off" } as const;
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person } as const;
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace, name: "Slow", input: { model }, by },
			ctx,
		);
		return sessionOf(made.workspace);
	}, context);
}

/** `session`'s main conversation. */
async function mainConversation(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** Fails for anything the server reported, but that the usage plugin isn't there to take Claude's usage. */
function assertNoFailure({ errors }: TestServer): void {
	const others = errors.filter((error) => !JSON.stringify(error).includes('"registry_undeclared"'));
	assert.deepEqual(others, []);
}

/** The assistant texts of `view`, a conversation's window. Throws once its run ended for good without an answer. */
function answersOf(view: unknown): string[] {
	// The view is `unknown` in the conversation's contract; the page's type says what it holds.
	const { entries = [], docs } = (view ?? {}) as Partial<ConversationView>;
	const live = docs?.["pi.live"] as { readonly runFailure?: { readonly detail?: string } } | undefined;
	// Pi doesn't ask again after this: a wait would never end.
	assert.equal(live?.runFailure?.detail, undefined, "the run ended without an answer");
	return entries.flatMap(({ kind, model }) => {
		const message = kind === "pi.assistant" ? model?.[0] : undefined;
		if (message?.role !== "assistant") return [];
		return message.content.flatMap((part) => (part.type === "text" ? [part.text] : []));
	});
}

it("answers a turn an apply interrupted, cold and warm, while the new code starts slowly and lists no models", async (t) => {
	assert.equal(
		fallbackClaudeModels(ANTHROPIC_MODELS).some(({ id }) => id === MODEL),
		false,
	);
	const interrupted = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
	const turns: number[] = [];
	const texts = ["held", "first answer", "held", "second answer"];
	const { server, apply, slowNextStart, folder } = await appliedServer(t, async (_request, turn) => {
		const text = texts[turns.push(turn) - 1] ?? "one too many";
		if (text === "held") {
			interrupted[turns.length === 1 ? 0 : 1]!.resolve();
			// Never answered: the apply ends the process that waits.
			await new Promise<void>((resolve) => t.after(() => resolve()));
		}
		return { type: "text", text };
	});
	const session = await claudeSession(server);
	// From here on the CLI never lists its models: the new code has only those saved.
	setTestEnvironment(t, { FAKE_GATE: join(folder, "never") });
	await slowNextStart();
	const answers: string[][] = [];
	for (const [index, reached] of interrupted.entries()) {
		await asOwner(server, async (ctx) => {
			const conversation = await mainConversation(session, ctx);
			const { view } = withTicks(conversation, "read")!;
			const { submit } = withTicks(conversation, "send")!;
			await submit({ parts: [`Message ${index}`], whenBusy: "steer", requestId: uuidv7() }, ctx);
			// Ends with the request; the wait beside it is for a run that fails before it asks.
			const answered = until(view, (now) => answersOf(now).length > index, within("the request", ctx));
			await Promise.race([reached.promise, answered]);
		});
		await apply("server.ts", "worker.ts");
		await asOwner(server, async (ctx) => {
			const { view } = withTicks(await mainConversation(session, ctx), "read")!;
			const expected = texts[index * 2 + 1]!;
			const answered = await until(view, (now) => answersOf(now).includes(expected), within(expected, ctx));
			answers.push(answersOf(answered));
		});
	}
	assert.deepEqual(answers, [["first answer"], ["first answer", "second answer"]]);
	// Each process counts its turns: cold and interrupted, again in a new one, its warm second, again in a new one.
	assert.deepEqual(turns, [1, 1, 2, 1]);
	assertNoFailure(server);
});

it("tells an open page the CLI's login after a start, and after an apply", async (t) => {
	const { server, apply } = await appliedServer(t);
	const provider = await seededProvider(server);
	const login = (email: string) => ({ FAKE_STATUS: JSON.stringify({ loggedIn: true, email }) });
	await asOwner(server, async (ctx) => {
		const { cliStatus } = await ctx.get(ClaudeCodeProviderKind.contract, provider);
		await until(cliStatus, ({ loggedIn }) => loggedIn, within("the first check", ctx));
		setTestEnvironment(t, login("bea@example.com"));
		await apply("server.ts");
		const status = await until(cliStatus, ({ account }) => account !== undefined, within("the next check", ctx));
		assert.equal(status.account, "bea@example.com");
	});
	assertNoFailure(server);
});
