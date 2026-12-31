// A sign-in's listener holds a port of this machine: it has to end with the server code that opened it. On a real server
// part, reloaded and closed as an apply and a stop do; no browser and no Microsoft, as no sign-in is finished.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	type PiRoamPrincipal,
	withTicks,
	type WithTicks,
} from "@earendil-works/pi-roam/v1";
import {
	builtInPlugin,
	type KindServer,
	kindServer,
	type PagePerson,
	pluginFacet,
} from "@earendil-works/pi-roam/v1/testing";
import { type Microsoft365Id, Microsoft365Kind } from "../contract.ts";
import { REDIRECT_URI_DEFAULT } from "../own.ts";
import server from "../server.ts";

const PLUGIN = { name: "michalvavra.microsoft-365", root: fileURLToPath(new URL("../", import.meta.url)), server };
const EMAIL = "ann@example.com";
const CLIENT_ID = "11111111-2222-4333-8444-555555555555";

type ManagedConnection = WithTicks<(typeof Microsoft365Kind)["contract"], ["manage"]>;

let pi: KindServer<typeof Microsoft365Kind>;
let admin: PagePerson;
let connection: Microsoft365Id;

/** Starts a Pi with a connection that has an account, and an Admin of it. */
async function startPi() {
	pi = await kindServer(PLUGIN, Microsoft365Kind, context, [
		await pluginFacet(builtInPlugin("secrets"), "server", context),
	]);
	admin = await pi.person("Ann");
	connection = await pi.thingIn(pi.pi, "Microsoft 365");
	await pi.role(pi.pi, connection, { kind: "person", person: admin.person }, "admin");
	await managing((manage, ctx) =>
		manage.addAccount({ email: EMAIL, clientId: CLIENT_ID, tenant: "", redirectUri: "" }, ctx),
	);
}

beforeEach(startPi);
afterEach(() => pi.close());

/** Runs `act` as the Admin, on a page that is left at once. */
function managing<T>(act: (manage: ManagedConnection, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return pi.holding(admin, pi.pi, connection, (ref, ctx) => {
		const manage = withTicks(ref, "manage");
		assert.ok(manage);
		return act(manage, ctx);
	});
}

/** Starts Ann's sign-in; Microsoft's page to open. */
async function startSignIn(): Promise<string> {
	return (await managing((manage, ctx) => manage.startSignIn({ email: EMAIL }, ctx))).url;
}

/** Whether a sign-in's listener waits at `redirectUri`: it refuses a return that isn't its own. */
function isListening(redirectUri = REDIRECT_URI_DEFAULT): Promise<boolean> {
	return fetch(redirectUri).then(
		({ status }) => status === 400,
		() => false,
	);
}

describe("a sign-in still waiting", () => {
	it("frees its port at a reload, and another starts on it", async () => {
		assert.match(await startSignIn(), /^https:\/\/login\.microsoftonline\.com\//);
		assert.equal(await isListening(), true, "it goes on after its page was left");
		await pi.reload();
		assert.equal(await isListening(), false);
		await startSignIn();
		assert.equal(await isListening(), true);
	});

	it("frees its port when the server closes, and another server starts one on it", async () => {
		await startSignIn();
		assert.equal(await isListening(), true);
		await pi.close();
		assert.equal(await isListening(), false);
		await startPi();
		await startSignIn();
		assert.equal(await isListening(), true);
	});

	it("ends when its account is removed, signs in through another app or comes back elsewhere", async () => {
		await startSignIn();
		assert.equal(await isListening(), true);
		const tenant = "example.com";
		await managing((manage, ctx) => manage.editAccount({ email: EMAIL, tenant }, ctx));
		assert.equal(await isListening(), false);
		assert.match(await startSignIn(), /^https:\/\/login\.microsoftonline\.com\/example\.com\//);
		assert.equal(await isListening(), true);
		const redirectUri = "http://127.0.0.1:53997/back";
		await managing((manage, ctx) => manage.editAccount({ email: EMAIL, redirectUri }, ctx));
		assert.equal(await isListening(), false);
		await startSignIn();
		assert.equal(await isListening(redirectUri), true);
		await managing((manage, ctx) => manage.removeAccount({ email: EMAIL }, ctx));
		assert.equal(await isListening(redirectUri), false);
	});
});
