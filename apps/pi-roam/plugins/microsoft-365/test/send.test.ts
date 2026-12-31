// Sending and changing on a real server with a real session's worker, Pi's own Secrets and a stand-in for Microsoft: a draft waits
// for a person, goes as they left it, and never without them.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	sessionOf,
	type ThingId,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { UNNEEDED_BUILT_INS } from "../../../shared/unneeded-built-ins.ts";
import { AccountStore } from "../account-store.ts";
import { Microsoft365Kind, type SendPreview } from "../contract.ts";
import { secretSignInStore } from "../sign-in-store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const EMAIL = "ann@example.com";
const realFetch = globalThis.fetch;

let t: TestServer;
let folder: string;
let owner: PagePerson;
let connection: ThingId;
let calls: { readonly method: string; readonly path: string; readonly body: unknown; readonly bearer: string | null }[];

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "ms365-send-"));
	calls = [];
	globalThis.fetch = async (input, init) => {
		const url = new URL(input instanceof globalThis.Request ? input.url : String(input));
		if (url.origin !== "https://graph.microsoft.com") return realFetch(input, init);
		const method = init?.method ?? "GET";
		const bearer = new Headers(init?.headers).get("Authorization");
		calls.push({ method, path: url.pathname, body: init?.body && JSON.parse(String(init.body)), bearer });
		if (url.pathname.endsWith("/send")) return new Response(null, { status: 202 });
		if (url.pathname.endsWith("/attachments")) return Response.json({ value: [] });
		return Response.json({
			id: "d",
			isDraft: true,
			subject: "Offer",
			toRecipients: [{ emailAddress: { address: "petr@example.com" } }],
			body: { contentType: "html", content: "<html><body><div>Hello</div></body></html>" },
		});
	};
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER], leaveOut: UNNEEDED_BUILT_INS }, context);
	owner = await machineOwner(t, context);
	connection = await t.host.root(async (ctx) => {
		const vault = (await ctx.get(OneThing, { kind: FileVaultKind.name })).thing;
		await until(vault, (id) => id !== "", within("the file vault", ctx));
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const things = await ctx.get(ThingsList, { workspace: pi, kind: Microsoft365Kind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the connection", ctx))).rows;
		return idOf(Microsoft365Kind, row!)!;
	}, context);
	await t.host.root(async (ctx) => {
		const account = { email: EMAIL, clientId: "client", tenant: "tenant", redirectUri: "" };
		await (await ctx.get(AccountStore, {})).add({ thing: connection, account }, ctx);
	}, context);
	await secretSignInStore(t.host, connection).keep({
		email: EMAIL,
		clientId: "client",
		tenant: "tenant",
		scopes: ["Mail.Send"],
		accessToken: "kept-in-secrets",
		refreshToken: "again",
		expiresAt: Date.now() + 3_600_000,
	});
});

afterEach(async () => {
	await t?.close(context);
	globalThis.fetch = realFetch;
	await rm(folder, { recursive: true, force: true });
});

const sends = () => calls.filter(({ path }) => path.endsWith("/send"));

describe("sendDraft", () => {
	it("waits for a person, and sends the mail as they left it", async () => {
		const session = await sessionSending({ draft: "d" });
		const done = send(session);
		const { request, input } = await asked();
		assert.deepEqual([input.to, input.subject, input.text], [["petr@example.com"], "Offer", "Hello"]);
		assert.equal(sends().length, 0, "parked until answered");
		const { draft, account, digest, cc, bcc, subject } = input;
		const answer = { draft, account, digest, cc, bcc, subject, to: ["eva@example.com"], text: "Hello Eva" };
		await as(owner, async (ctx) => (await ctx.get(Request, { request })).answer!({ answer }, ctx));
		const said = JSON.stringify(await done);
		assert.equal(sends().length, 1);
		const patch = calls.find(({ method }) => method === "PATCH")!;
		assert.match(JSON.stringify(patch.body), /eva@example\.com[\s\S]*<div>Hello Eva<\/div>/);
		assert.ok(calls.every(({ bearer }) => bearer === "Bearer kept-in-secrets"));
		assert.match(said, /edited/, "the agent hears it was changed");
		assert.doesNotMatch(said, /kept-in-secrets/);
	});

	it("finds the session's connection by itself", async () => {
		const session = await sessionSending({ connection: undefined, draft: "d" });
		const done = send(session);
		const { request } = await asked();
		const { draft, account, digest, to, cc, bcc, subject, text } = (await asked()).input;
		const answer = { draft, account, digest, to, cc, bcc, subject, text };
		await as(owner, async (ctx) => (await ctx.get(Request, { request })).answer!({ answer }, ctx));
		await done;
		assert.equal(sends().length, 1);
	});

	it("sends nothing when the person declines", async () => {
		const session = await sessionSending({ draft: "d" });
		const done = send(session);
		const { request } = await asked();
		await as(owner, async (ctx) => (await ctx.get(Request, { request })).decline!({}, ctx));
		assert.match(JSON.stringify(await done), /declined/);
		assert.equal(sends().length, 0);
	});

	it("asks even when the agent brings an approval of its own", async () => {
		const session = await sessionSending({ draft: "d", approval: uuidv7() });
		const done = send(session);
		const { request } = await asked();
		assert.equal(sends().length, 0);
		await as(owner, async (ctx) => (await ctx.get(Request, { request })).decline!({}, ctx));
		await done;
		assert.equal(sends().length, 0);
	});
});

describe("write", () => {
	const CALL = { method: "POST", path: "/me/events", body: { subject: "Standup" } };
	const SHOWN = 'POST /me/events\n{\n  "body": {\n    "subject": "Standup"\n  }\n}';
	const changes = () =>
		calls.filter(({ method }) => method !== "GET").map(({ method, path, body }) => [method, path, body]);

	/** The approval of the call an agent is making; fails at once when the call ended without asking. */
	const askedBefore = (done: Promise<ConversationView>) =>
		Promise.race([asked(), done.then((view) => assert.fail(`nobody was asked: ${JSON.stringify(view.entries)}`))]);

	it("changes nothing when the person declines", async () => {
		const done = send(await sessionCalling("write", { call: CALL }));
		const { request, input } = await askedBefore(done);
		assert.deepEqual(input, { call: SHOWN });
		assert.deepEqual(calls, [], "parked until answered");
		await as(owner, async (ctx) => (await ctx.get(Request, { request })).decline!({}, ctx));
		assert.match(JSON.stringify(await done), /declined/);
		assert.deepEqual(calls, []);
	});

	it("makes the call once when the person allows it", async () => {
		const done = send(await sessionCalling("write", { call: CALL }));
		const { request } = await askedBefore(done);
		assert.deepEqual(calls, [], "parked until answered");
		await as(owner, async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { allow: true } }, ctx));
		await done;
		assert.deepEqual(changes(), [["POST", "/v1.0/me/events", { subject: "Standup" }]]);
	});
});

describe("secretSignInStore", () => {
	// A sign-in as version 0.3.3 put it in the vault. Never changed: people's sign-ins are stored so.
	const VAULT_VALUE =
		'{"email":"ann@example.com","clientId":"client","tenant":"tenant","scopes":["offline_access","Mail.Send"],' +
		'"accessToken":"access","refreshToken":"refresh","expiresAt":1798761600000}';
	const VAULT_SIGN_IN = {
		email: "ann@example.com",
		clientId: "client",
		tenant: "tenant",
		scopes: ["offline_access", "Mail.Send"],
		accessToken: "access",
		refreshToken: "refresh",
		expiresAt: 1798761600000,
	};

	it("reads a sign-in version 0.3.3 kept", async () => {
		await t.host.root(async (ctx) => {
			const value = new TextEncoder().encode(VAULT_VALUE);
			const token = await (await ctx.get(Secrets, {})).put({ thing: connection, value }, ctx);
			const app = { email: EMAIL, clientId: "client", tenant: "tenant" };
			await (await ctx.get(AccountStore, {})).select({ thing: connection, app, token }, ctx);
		}, context);
		assert.deepEqual(await secretSignInStore(t.host, connection).read(EMAIL), VAULT_SIGN_IN);
	});

	it("keeps a sign-in as version 0.3.3 did", async () => {
		await secretSignInStore(t.host, connection).keep(VAULT_SIGN_IN);
		const kept = await t.host.root(async (ctx) => {
			const store = await ctx.get(AccountStore, {});
			const [row] = (await store.signIns.ofThing.page({ thing: connection }, 10, ctx)).items;
			const held = { thing: connection, token: row!.token };
			return withSecret(await ctx.get(Secrets, {}), held, (bytes) => new TextDecoder().decode(bytes), ctx);
		}, context);
		assert.equal(kept, VAULT_VALUE);
	});

	it("keeps, renews and forgets a sign-in in Secrets", async () => {
		const store = secretSignInStore(t.host, connection);
		const first = (await store.read(EMAIL))!;
		const renewed = { ...first, accessToken: "next", refreshToken: "next" };
		assert.equal(await store.renew(first, renewed), true);
		assert.deepEqual(await store.read(EMAIL), renewed);
		assert.equal(await store.renew(first, { ...first, accessToken: "late" }), false, "it is not the one kept");
		const anew = { ...first, accessToken: "anew", refreshToken: "anew" };
		await store.keep(anew);
		await store.remove(EMAIL, renewed);
		assert.deepEqual(await store.read(EMAIL), anew, "only the one that ended goes");
		await store.remove(EMAIL);
		assert.deepEqual([await store.read(EMAIL), await store.renew(anew, first)], [undefined, false]);
	});

	it("keeps nothing for an account that went or signs in through another app", async () => {
		const store = secretSignInStore(t.host, connection);
		const kept = (await store.read(EMAIL))!;
		await assert.rejects(store.keep({ ...kept, clientId: "other" }), /changed or removed/);
		assert.deepEqual(await store.read(EMAIL), kept);
		await assert.rejects(store.keep({ ...kept, email: "leo@example.com" }), /changed or removed/);
		assert.equal(await store.read("leo@example.com"), undefined);
	});
});

/** A session whose model calls send_draft with `args`, then answers "Done.". */
function sessionSending(args: object): Promise<SessionId> {
	return sessionCalling("send_draft", args);
}

/** A session whose model calls the connection's `tool` with `args`, then answers "Done.". */
async function sessionCalling(tool: "send_draft" | "write", args: object): Promise<SessionId> {
	const by = { kind: "person", person: owner.person } as const;
	const home = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const input = { folder: ids.folder(folder) };
		return (await makeWorkspace(things, Project, { workspace: pi, name: "Home", input, by }, ctx)).workspace;
	}, context);
	const code = `return await tools.michalvavra__microsoft_365__connection__${tool}(${JSON.stringify({ connection, ...args })});`;
	const provider = await testModelProvider(
		t,
		{ workspace: home, by: owner, script: [callAnswer("codemode", { code }), "Done."] },
		context,
	);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	return t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: home, name: "Mail", input: { model }, by },
			ctx,
		);
		return sessionOf(made.workspace);
	}, context);
}

/** Sends the owner's input to `session`; its conversation once the agent answered. */
function send(session: SessionId): Promise<ConversationView> {
	return as(owner, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
		const { view } = withTicks(feed, "read")!;
		// The feed's view is typed as JSON; the page's type says what is in it.
		const done = (now: unknown) =>
			(now as ConversationView | null)?.entries.some(
				(entry) => entry.kind === "pi.assistant" && JSON.stringify(entry.model).includes("Done."),
			) ?? false;
		return (await until(view, done, within("the answer", ctx))) as ConversationView;
	});
}

/** The approval the owner is asked for: waits for it in their Inbox. */
function asked() {
	return as(owner, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		const watching = await inbox.revision.watch(ctx);
		try {
			for (;;) {
				const revision = inbox.revision.value;
				const [row] = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
				if (row !== undefined) {
					const view = await (await ctx.get(Request, { request: row.request })).read!({}, ctx);
					// A `send` request's input, checked against its schema as it was raised; `write`'s cases compare it whole.
					return { request: row.request, input: view.input as unknown as SendPreview };
				}
				await until(inbox.revision, (now) => now !== revision, within("the approval", ctx));
			}
		} finally {
			await watching.stop();
		}
	});
}

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}
