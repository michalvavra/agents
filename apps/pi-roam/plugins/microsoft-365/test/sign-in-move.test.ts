// The update from version 0.3.3, on a store its own code wrote (`old-plugin/`): the old plugin runs on a real server, is
// stopped, and this one starts on the same data. No config file is there to read.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type ThingId,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { owner as machineOwner, type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { UNNEEDED_BUILT_INS } from "../../../shared/unneeded-built-ins.ts";
import { AccountStore } from "../account-store.ts";
import { type ConfiguredAccount, Microsoft365Kind } from "../contract.ts";
import { SignInRows, secretSignIns, type SignIn } from "./old-plugin/sign-in-store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const OLD = fileURLToPath(new URL("./old-plugin/", import.meta.url));
const APP = "11111111-2222-4333-8444-555555555555";
const realFetch = globalThis.fetch;

let t: TestServer | undefined;
/** What was asked of Graph: the path, with whose token. */
let asked: (readonly [string, string | null])[];

beforeEach(() => {
	asked = [];
	globalThis.fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.origin !== "https://graph.microsoft.com") return realFetch(input, init);
		asked.push([url.pathname, new Headers(init?.headers).get("Authorization")]);
		return Response.json({ value: [] });
	};
});
afterEach(async () => {
	await t?.close(context);
	t = undefined;
	globalThis.fetch = realFetch;
});

function oldSignIn(name: string): SignIn {
	return {
		email: `${name}@example.com`,
		clientId: APP,
		tenant: "example.com",
		scopes: ["offline_access", "Mail.Send"],
		accessToken: `token-of-${name}`,
		refreshToken: `refresh-of-${name}`,
		expiresAt: Date.now() + 3_600_000,
	};
}

function movedAccount(name: string): ConfiguredAccount {
	return { email: `${name}@example.com`, clientId: APP, tenant: "example.com", redirectUri: "", signedIn: true };
}

/** Starts `plugin` on the data the server before left, if any; the connection. */
async function startOn(plugin: string): Promise<ThingId> {
	const before = t;
	await before?.stop(context);
	t = await testServer(
		{
			plugins: [plugin],
			leaveOut: UNNEEDED_BUILT_INS,
			...(before === undefined ? {} : { dataDir: before.dataDir }),
		},
		context,
	);
	return t.host.root(async (ctx) => {
		const vault = (await ctx.get(OneThing, { kind: FileVaultKind.name })).thing;
		await until(vault, (id) => id !== "", within("the file vault", ctx));
		const { thing } = await ctx.get(OneThing, { kind: Microsoft365Kind.name });
		return until(thing, (id) => id !== "", within("the connection", ctx));
	}, context);
}

/** Keeps a sign-in for each of `names` with version 0.3.3's own code. */
async function keepWithOldPlugin(...names: string[]): Promise<ThingId> {
	const connection = await startOn(OLD);
	for (const name of names) await secretSignIns(t!.host, connection).keep(oldSignIn(name));
	return connection;
}

/** Runs `act` on the connection as the owner. */
async function managing<T>(connection: ThingId, act: (manage: Managed, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) {
	const client = await t!.client(await machineOwner(t!, context), context);
	return client.root(async (ctx) => act(await manageOf(connection, ctx), ctx), context);
}
type Managed = Awaited<ReturnType<typeof manageOf>>;
async function manageOf(thing: ThingId, ctx: Ctx<PiRoamPrincipal>) {
	const pi = await t!.host.root(async (own) => (await own.get(Things, {})).pi({}, own), context);
	const manage = withTicks(await ctx.get(Microsoft365Kind.contract, { workspace: pi, thing }), "manage");
	assert.ok(manage);
	return manage;
}

/** The accounts once the move's first pass is over: `listAccounts` waits for it. */
function accountsAfterMove(connection: ThingId): Promise<readonly ConfiguredAccount[]> {
	return managing(connection, async (manage, ctx) => {
		const { accounts } = await manage.listAccounts({}, ctx);
		return until(manage.accounts, (list) => list.length === accounts.length, within("the accounts", ctx));
	});
}

describe("the update from version 0.3.3", () => {
	it("keeps the signed-in account, which goes on working with nothing asked again", async () => {
		await keepWithOldPlugin("ann");
		const connection = await startOn(ROOT);
		// The very first thing asked of the new version: it waits for the move, and finds the account.
		const mail = await managing(connection, (manage, ctx) => manage.listUnreadMail({ page: 0 }, ctx));
		assert.deepEqual(mail, { kind: "mail", rows: [], more: false });
		assert.deepEqual(asked, [["/v1.0/me/mailFolders/inbox/messages", "Bearer token-of-ann"]]);
		assert.deepEqual(await accountsAfterMove(connection), [movedAccount("ann")]);
	});

	it("doesn't bring back an account a person removed", async () => {
		await keepWithOldPlugin("ann", "eva");
		let connection = await startOn(ROOT);
		await accountsAfterMove(connection);
		await managing(connection, (manage, ctx) => manage.removeAccount({ email: "ann@example.com" }, ctx));
		connection = await startOn(ROOT);
		assert.deepEqual(await accountsAfterMove(connection), [movedAccount("eva")]);
	});

	it("goes on where a stop left it, what is moved already staying as it is", async () => {
		await keepWithOldPlugin("ann");
		await accountsAfterMove(await startOn(ROOT));
		// One account moved and one sign-in without its account: a move stopped half way.
		await keepWithOldPlugin("eva");
		const connection = await startOn(ROOT);
		assert.deepEqual(await accountsAfterMove(connection), [movedAccount("ann"), movedAccount("eva")]);
	});

	it("moves the others when a secret is gone or damaged, and that account can be added anew", async () => {
		const old = await keepWithOldPlugin("ann", "bob", "eva", "leo");
		await t!.host.root(async (ctx) => {
			const rows = await (await ctx.get(SignInRows, {})).list({ thing: old }, ctx);
			const tokenOf = (name: string) => rows.find(({ email }) => email === `${name}@example.com`)!.token;
			const secrets = await ctx.get(Secrets, {});
			await secrets.remove({ thing: old, token: tokenOf("ann") }, ctx);
			await secrets.replace({ thing: old, token: tokenOf("eva"), value: new TextEncoder().encode("{") }, ctx);
		}, context);
		const connection = await startOn(ROOT);
		assert.deepEqual(await accountsAfterMove(connection), [movedAccount("bob"), movedAccount("leo")]);
		await managing(connection, (manage, ctx) =>
			manage.addAccount({ email: "ann@example.com", clientId: APP, tenant: "", redirectUri: "" }, ctx),
		);
		const [ann] = await accountsAfterMove(connection);
		assert.deepEqual(ann, {
			email: "ann@example.com",
			clientId: APP,
			tenant: "common",
			redirectUri: "",
			signedIn: false,
		});
	});

	it("removes a secret that a stop left without its account", async () => {
		let connection = await keepWithOldPlugin("ann");
		const lost = await t!.host.root(async (ctx) => {
			const value = new TextEncoder().encode("{}");
			return (await ctx.get(Secrets, {})).put({ thing: connection, value }, ctx);
		}, context);
		connection = await startOn(ROOT);
		assert.deepEqual(await accountsAfterMove(connection), [movedAccount("ann")]);
		await t!.host.root(async (ctx) => {
			const secrets = await ctx.get(Secrets, {});
			await assert.rejects(secrets.get({ thing: connection, token: lost }, ctx));
			const { items } = await (await ctx.get(AccountStore, {})).signIns.ofThing.page({ thing: connection }, 10, ctx);
			assert.equal((await secrets.get({ thing: connection, token: items[0]!.token }, ctx)).length > 0, true);
		}, context);
	});
});
