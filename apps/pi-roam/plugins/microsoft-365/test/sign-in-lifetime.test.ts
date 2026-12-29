// A sign-in's listener holds a port of this machine: it has to end with the server code that opened it. On a real server
// part, reloaded and closed as an apply and a stop do; no browser and no Microsoft, as no sign-in is finished.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, withTicks } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, type PagePerson } from "@earendil-works/pi-roam/v1/testing";
import { type Microsoft365Id, Microsoft365Kind } from "../contract.ts";
import server from "../server.ts";

const PLUGIN = { name: "michalvavra.microsoft-365", root: fileURLToPath(new URL("../", import.meta.url)), server };
const EMAIL = "ann@example.com";
const REDIRECT = "http://localhost:53998/callback";
const HOME = process.env.HOME;

let folder: string;
let pi: KindServer<typeof Microsoft365Kind>;
let admin: PagePerson;
let connection: Microsoft365Id;

/** Starts a Pi with a connection, and an Admin of it. */
async function startPi() {
	pi = await kindServer(PLUGIN, Microsoft365Kind, context);
	admin = await pi.person("Ann");
	connection = await pi.thingIn(pi.pi, "Microsoft 365");
	await pi.role(pi.pi, connection, { kind: "person", person: admin.person }, "admin");
}

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "ms365-lifetime-"));
	await mkdir(join(folder, ".pi", "microsoft-365"), { recursive: true });
	const account = { email: EMAIL, client_id: "client", tenant: "tenant", redirect_uri: REDIRECT };
	await writeFile(join(folder, ".pi", "microsoft-365", "config.json"), JSON.stringify({ accounts: [account] }));
	process.env.HOME = folder;
	await startPi();
});

afterEach(async () => {
	await pi.close();
	process.env.HOME = HOME;
	await rm(folder, { recursive: true, force: true });
});

/** Starts Ann's sign-in from a page that is left at once; Microsoft's page to open. */
function startSignIn(): Promise<string> {
	return pi.holding(admin, pi.pi, connection, async (ref, ctx) => {
		const manage = withTicks(ref, "manage");
		assert.ok(manage);
		return (await manage.startSignIn({ email: EMAIL }, ctx)).url;
	});
}

/** Whether a sign-in's listener has the port: it refuses a return that isn't its own. */
function isListening(): Promise<boolean> {
	return fetch(REDIRECT).then(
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
});
