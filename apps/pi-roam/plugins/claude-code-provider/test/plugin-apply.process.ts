// An apply of the plugin's own edit on a whole test server with a real session worker: a turn under way still ends with an
// answer. An open page is in `plugin-apply-status.process.ts`, a file of its own so that both run at once.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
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
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, type TestServer, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { fallbackClaudeModels } from "../claude-models.ts";
import { ClaudeCodeProviderKind } from "../contract.ts";
import { ANTHROPIC_MODELS, setTestEnvironment } from "./claude-fixture.ts";
import { appliedServer, asOwner, assertNoFailure, seededProvider } from "./provider-server.ts";

/** Discovered only: the fallback models lack it. */
const MODEL = "claude-opus-5-6";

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
