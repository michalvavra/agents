// The accounts of a connection on a real server with Pi's own Secrets: who may change them, what a change does to the
// sign-in, how a sign-in is kept there, and what holders of versions 3 and 4 are answered. One server for all; each case
// has accounts of its own.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	builtInPlugin,
	ids,
	kindServer,
	owner as machineOwner,
	type PagePerson,
	person,
	pluginFacet,
	refused,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { UNNEEDED_BUILT_INS } from "../../../shared/unneeded-built-ins.ts";
import { type AccountSetup, AccountStore } from "../account-store.ts";
import { type ConfiguredAccount, type Microsoft365Id, Microsoft365Kind } from "../contract.ts";
import { Microsoft365KindV3, Microsoft365KindV4 } from "../contract-history.ts";
import server from "../server.ts";
import { removeLostSecrets, secretSignInStore } from "../sign-in-store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const APP = "11111111-2222-4333-8444-555555555555";
const OTHER_APP = "99999999-2222-4333-8444-555555555555";
const OWN_ADDRESS = "http://127.0.0.1:8400/Back";

let t: TestServer;
let pi: WorkspaceId;
let connection: Microsoft365Id;
let owner: PagePerson;

before(async () => {
	t = await testServer({ plugins: [ROOT], leaveOut: UNNEEDED_BUILT_INS }, context);
	owner = await machineOwner(t, context);
	await t.host.root(async (ctx) => {
		const vault = (await ctx.get(OneThing, { kind: FileVaultKind.name })).thing;
		await until(vault, (id) => id !== "", within("the file vault", ctx));
		pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const things = await ctx.get(ThingsList, { workspace: pi, kind: Microsoft365Kind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the connection", ctx))).rows;
		connection = idOf(Microsoft365Kind, row!)!;
	}, context);
});
after(() => t.close(context));

/** Runs `act` with the connection held as `who`. */
async function holding<T>(who: PiRoamPrincipal, act: (ref: Held, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) {
	const client = await t.client(who, context);
	return client.root(async (ctx) => act(await hold(ctx), ctx), context);
}
type Held = Awaited<ReturnType<typeof hold>>;
function hold(ctx: Ctx<PiRoamPrincipal>) {
	return ctx.get(Microsoft365Kind.contract, { workspace: pi, thing: connection });
}

/** Runs `act` as the owner, who may manage the connection. */
function managing<T>(act: (manage: Managed, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) {
	return holding(owner, (ref, ctx) => act(managed(ref), ctx));
}
type Managed = ReturnType<typeof managed>;
function managed(ref: Held) {
	const manage = withTicks(ref, "manage");
	assert.ok(manage);
	return manage;
}

/** Account `email` as the page is shown it, once it `is` so. */
function shown(email: string, is: (account: ConfiguredAccount | undefined) => boolean) {
	return managing(async ({ accounts }, ctx) => {
		const of = (list: readonly ConfiguredAccount[]) => list.find((one) => one.email === email);
		return of(await until(accounts, (list) => is(of(list)), within(`${email} in the list`, ctx)));
	});
}

/** Adds `account` and signs it in; the token of its secret. */
async function signedIn(account: AccountSetup): Promise<string> {
	await managing((manage, ctx) => manage.addAccount(account, ctx));
	const { email, clientId, tenant } = account;
	const tokens = { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000 };
	await secretSignInStore(t.host, connection).keep({ email, clientId, tenant, ...tokens, scopes: ["Mail.Read"] });
	return tokenOf(email);
}

/** The token of the secret that keeps `email`'s sign-in. */
function tokenOf(email: string): Promise<string> {
	return t.host.root(async (ctx) => {
		const { items } = await (await ctx.get(AccountStore, {})).signIns.ofThing.page({ thing: connection }, 100, ctx);
		return items.find((row) => row.email === email)!.token;
	}, context);
}

/** That the secret `token` is no more. */
async function assertSecretGone(token: string) {
	await t.host.root(async (ctx) => {
		await assert.rejects((await ctx.get(Secrets, {})).get({ thing: connection, token }, ctx));
	}, context);
}

describe("who may change the accounts", () => {
	it("is who may sign them in: an Editor only sees them", async () => {
		const editor = await person(t, { name: "Eda", in: [pi], role: "editor" }, context);
		await holding(editor, async (ref) => {
			assert.ok(withTicks(ref, "view"));
			assert.equal(withTicks(ref, "manage"), undefined);
			for (const member of ["addAccount", "editAccount", "removeAccount", "startSignIn", "signOut"] as const) {
				assert.equal(ref.granted.has(member), false, member);
			}
		});
	});

	it("is never an agent, also where its session's agents are Editors", async () => {
		const secrets = await pluginFacet(builtInPlugin("secrets"), "server", context);
		const plugin = { name: "michalvavra.microsoft-365", root: ROOT, server };
		const kind = await kindServer(plugin, Microsoft365Kind, context, [secrets]);
		try {
			const session = ids.session("s1");
			const place = await kind.workspace(session);
			const thing = await kind.thingIn(place);
			assert.deepEqual(await kind.granted({ kind: "worker", session }, place, thing), [
				"draftMail",
				"draftReply",
				"graphRead",
				"graphWrite",
				"listAccounts",
				"previewDraft",
				"read",
				"readThread",
				"searchMail",
				"sendDraft",
				"write",
			]);
		} finally {
			await kind.close();
		}
	});
});

describe("addAccount", () => {
	it("keeps the account signed out, its email and app in one spelling, common for no tenant, its redirect URI as typed", async () => {
		const typed = {
			email: " Add@Example.com ",
			clientId: ` ${APP.toUpperCase()}`,
			tenant: "",
			redirectUri: ` ${OWN_ADDRESS} `,
		};
		await managing((manage, ctx) => manage.addAccount(typed, ctx));
		assert.deepEqual(await shown("add@example.com", (account) => account !== undefined), {
			email: "add@example.com",
			clientId: APP,
			tenant: "common",
			redirectUri: OWN_ADDRESS,
			signedIn: false,
		});
	});

	it("refuses what is no email, app, tenant or redirect URI, and an account there already", async () => {
		const good = { email: "twice@example.com", clientId: APP, tenant: "example.com", redirectUri: "" };
		await managing(async (manage, ctx) => {
			await refused(manage.addAccount({ ...good, email: "Ann <ann@example.com>" }, ctx), "invalid", "badAddress");
			await refused(manage.addAccount({ ...good, clientId: "client" }, ctx), "invalid", "badClientId");
			await refused(manage.addAccount({ ...good, tenant: "../common" }, ctx), "invalid", "badTenant");
			const elsewhere = { ...good, redirectUri: "http://0.0.0.0:8400/callback" };
			await refused(manage.addAccount(elsewhere, ctx), "invalid", "badRedirectUri");
			await manage.addAccount(good, ctx);
			await refused(manage.addAccount({ ...good, clientId: OTHER_APP }, ctx), "invalid", "accountExists");
		});
		const kept = await shown(good.email, (account) => account !== undefined);
		assert.equal(kept?.clientId, APP);
	});
});

describe("editAccount", () => {
	it("changes only what it names, and signs out of the app before", async () => {
		const app = { email: "edit@example.com", clientId: APP, tenant: "common", redirectUri: OWN_ADDRESS };
		const token = await signedIn(app);
		assert.equal((await shown(app.email, (account) => account?.signedIn === true))?.signedIn, true);
		await managing((manage, ctx) => manage.editAccount({ email: app.email, tenant: "example.com" }, ctx));
		const changed = await shown(app.email, (account) => account?.tenant === "example.com");
		assert.deepEqual(changed, { ...app, tenant: "example.com", signedIn: false });
		await assertSecretGone(token);
		await managing((manage, ctx) => manage.editAccount({ email: app.email, clientId: OTHER_APP }, ctx));
		const again = await shown(app.email, (account) => account?.clientId === OTHER_APP);
		assert.deepEqual(again, { ...app, clientId: OTHER_APP, tenant: "example.com", signedIn: false });
	});

	it("leaves the sign-in when its app stays, or what is named is refused", async () => {
		const app = { email: "same@example.com", clientId: APP, tenant: "common", redirectUri: "" };
		await signedIn(app);
		await managing(async (manage, ctx) => {
			await manage.editAccount({ email: app.email, clientId: APP.toUpperCase(), tenant: "" }, ctx);
			await refused(manage.editAccount({ email: app.email, tenant: "no tenant" }, ctx), "invalid", "badTenant");
			await refused(manage.editAccount({ email: "no@example.com", tenant: "" }, ctx), "invalid", "accountGone");
		});
		await managing((manage, ctx) => manage.editAccount({ email: app.email, redirectUri: OWN_ADDRESS }, ctx));
		const changed = await shown(app.email, (account) => account?.redirectUri === OWN_ADDRESS);
		assert.deepEqual(changed, { ...app, redirectUri: OWN_ADDRESS, signedIn: true });
		const kept = await secretSignInStore(t.host, connection).read(app.email);
		assert.deepEqual([kept?.clientId, kept?.refreshToken], [APP, "r"]);
	});
});

describe("removeAccount", () => {
	it("takes the account, its sign-in and its secret, and may be repeated", async () => {
		const app = { email: "gone@example.com", clientId: APP, tenant: "common", redirectUri: "" };
		const token = await signedIn(app);
		await managing((manage, ctx) => manage.removeAccount({ email: app.email }, ctx));
		assert.equal(await shown(app.email, (account) => account === undefined), undefined);
		await t.host.root(async (ctx) => {
			const { items } = await (
				await ctx.get(AccountStore, {})
			).signIns.ofThing.page({ thing: connection }, 100, ctx);
			assert.equal(
				items.some(({ email }) => email === app.email),
				false,
			);
		}, context);
		await assertSecretGone(token);
		await managing(async (manage, ctx) => {
			await manage.removeAccount({ email: app.email }, ctx);
			await refused(manage.startSignIn({ email: app.email }, ctx), "invalid", "accountGone");
		});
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

	before(async () => {
		// Past the connection, which takes no such client ID.
		const account = { email: "ann@example.com", clientId: "client", tenant: "tenant", redirectUri: "" };
		await t.host.root(async (ctx) => {
			await (await ctx.get(AccountStore, {})).add({ thing: connection, account }, ctx);
		}, context);
	});

	it("reads a sign-in version 0.3.3 kept", async () => {
		await t.host.root(async (ctx) => {
			const value = new TextEncoder().encode(VAULT_VALUE);
			const token = await (await ctx.get(Secrets, {})).put({ thing: connection, value }, ctx);
			const app = { email: "ann@example.com", clientId: "client", tenant: "tenant" };
			await (await ctx.get(AccountStore, {})).select({ thing: connection, app, token }, ctx);
		}, context);
		assert.deepEqual(await secretSignInStore(t.host, connection).read("ann@example.com"), VAULT_SIGN_IN);
	});

	it("keeps a sign-in as version 0.3.3 did", async () => {
		await secretSignInStore(t.host, connection).keep(VAULT_SIGN_IN);
		const held = { thing: connection, token: await tokenOf("ann@example.com") };
		const kept = await t.host.root(async (ctx) => {
			return withSecret(await ctx.get(Secrets, {}), held, (bytes) => new TextDecoder().decode(bytes), ctx);
		}, context);
		assert.equal(kept, VAULT_VALUE);
	});

	it("keeps, renews and forgets a sign-in in Secrets", async () => {
		const email = "renewed@example.com";
		await signedIn({ email, clientId: APP, tenant: "common", redirectUri: "" });
		const store = secretSignInStore(t.host, connection);
		const first = (await store.read(email))!;
		const renewed = { ...first, accessToken: "next", refreshToken: "next" };
		assert.equal(await store.renew(first, renewed), true);
		assert.deepEqual(await store.read(email), renewed);
		assert.equal(await store.renew(first, { ...first, accessToken: "late" }), false, "it is not the one kept");
		const anew = { ...first, accessToken: "anew", refreshToken: "anew" };
		await store.keep(anew);
		await store.remove(email, renewed);
		assert.deepEqual(await store.read(email), anew, "only the one that ended goes");
		await store.remove(email);
		assert.deepEqual([await store.read(email), await store.renew(anew, first)], [undefined, false]);
	});

	it("keeps nothing for an account that went or signs in through another app", async () => {
		const email = "moved@example.com";
		await signedIn({ email, clientId: APP, tenant: "common", redirectUri: "" });
		const store = secretSignInStore(t.host, connection);
		const kept = (await store.read(email))!;
		await assert.rejects(store.keep({ ...kept, clientId: OTHER_APP }), /changed or removed/);
		assert.deepEqual(await store.read(email), kept);
		await assert.rejects(store.keep({ ...kept, email: "nobody@example.com" }), /changed or removed/);
		assert.equal(await store.read("nobody@example.com"), undefined);
	});
});

describe("removeLostSecrets", () => {
	it("removes a secret no sign-in names, and leaves those of the accounts", async () => {
		const app = { email: "kept@example.com", clientId: APP, tenant: "common", redirectUri: "" };
		await signedIn(app);
		const lost = await t.host.root(async (ctx) => {
			const value = new TextEncoder().encode("{}");
			const token = await (await ctx.get(Secrets, {})).put({ thing: connection, value }, ctx);
			await removeLostSecrets(ctx);
			return token;
		}, context);
		await assertSecretGone(lost);
		assert.equal((await secretSignInStore(t.host, connection).read(app.email))?.refreshToken, "r");
	});
});

describe("a holder of version 3", () => {
	it("is still answered the accounts as that version gave them", async () => {
		await managing((manage, ctx) =>
			manage.addAccount({ email: "old@example.com", clientId: APP, tenant: "", redirectUri: "" }, ctx),
		);
		const client = await t.client(owner, context);
		await client.root(async (ctx) => {
			const ref = await ctx.get(Microsoft365KindV3.contract, { workspace: pi, thing: connection });
			const answer = await withTicks(ref, "view")!.listAccounts({}, ctx);
			assert.deepEqual(Object.keys(answer).sort(), ["accounts", "configPath", "problem"]);
			assert.deepEqual([answer.configPath, answer.problem], ["", ""]);
			const [old] = answer.accounts.filter(({ email }) => email === "old@example.com");
			assert.deepEqual(old, { email: "old@example.com", signedIn: false });
		}, context);
	});
});

describe("a holder of version 4", () => {
	it("sees, adds and changes accounts as that version did, their redirect URI left as it is", async () => {
		const app = { email: "four@example.com", clientId: APP, tenant: "common" };
		const client = await t.client(owner, context);
		await client.root(async (ctx) => {
			const ref = await ctx.get(Microsoft365KindV4.contract, { workspace: pi, thing: connection });
			const manage = withTicks(ref, "manage");
			assert.ok(manage);
			await manage.addAccount(app, ctx);
			assert.equal((await shown(app.email, (account) => account !== undefined))?.redirectUri, "");
			await managing((now, own) => now.editAccount({ email: app.email, redirectUri: OWN_ADDRESS }, own));
			await manage.editAccount({ email: app.email, tenant: "example.com" }, ctx);
			const isChanged = ({ email, tenant }: { email: string; tenant: string }) =>
				email === app.email && tenant === "example.com";
			const list = await until(manage.accounts, (all) => all.some(isChanged), within("the change", ctx));
			assert.deepEqual(list.find(isChanged), { ...app, tenant: "example.com", signedIn: false });
		}, context);
		const kept = await shown(app.email, (account) => account?.tenant === "example.com");
		assert.equal(kept?.redirectUri, OWN_ADDRESS);
	});
});
