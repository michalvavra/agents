// Signing in against a stand-in for Microsoft: the browser's return, and the port its listener holds.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "node:net";
import { text } from "node:stream/consumers";
import { describe, it } from "node:test";
import { annSignIn } from "./memory-sign-ins.ts";
import { ANN, EMAIL, jsonAnswer, LATER, microsoftStandIn, newTokenAnswer, REDIRECT } from "./microsoft-stand-in.ts";

describe("createSignInFlow", () => {
	it("signs in through the browser's return, taking only the one it started", async (t) => {
		const { signIns, accounts, sent } = microsoftStandIn(t, null, newTokenAnswer);
		const page = new URL(await signIns.startSignIn(ANN));
		assert.equal(page.origin, "https://login.microsoftonline.com");
		assert.equal(page.searchParams.get("code_challenge_method"), "S256");
		assert.equal((await fetch(`${REDIRECT}?code=stolen&state=other`)).status, 400);
		assert.equal(sent.length, 0, "another state's code goes nowhere");
		assert.equal((await fetch(`${REDIRECT}?code=mine&state=${page.searchParams.get("state")}`)).status, 200);
		assert.match(String(sent[0]?.init.body), /code_verifier=/);
		assert.deepEqual((await accounts.listAccounts()).accounts, [{ email: EMAIL, signedIn: true }]);
		await assert.rejects(fetch(REDIRECT), "nothing listens any more");
	});

	it("uses the account's own redirect URI at Microsoft's page, for the listener and for the tokens", async (t) => {
		const { signIns, sent } = microsoftStandIn(t, null, newTokenAnswer);
		const redirectUri = "http://127.0.0.1:53998/Auth/back";
		const page = new URL(await signIns.startSignIn({ ...ANN, redirectUri }));
		assert.equal(page.searchParams.get("redirect_uri"), redirectUri);
		await assert.rejects(fetch(REDIRECT), "nothing listens at another address");
		assert.equal((await fetch(`${redirectUri}?code=mine&state=${page.searchParams.get("state")}`)).status, 200);
		assert.deepEqual(
			sent.map(({ init }) => new URLSearchParams(String(init.body)).get("redirect_uri")),
			[redirectUri],
		);
	});

	it("frees its port once closed, and starts nothing after", async (t) => {
		const first = microsoftStandIn(t, null, newTokenAnswer);
		await first.signIns.startSignIn(ANN);
		assert.equal((await fetch(REDIRECT)).status, 400, "it listens");
		await first.signIns.close();
		await assert.rejects(fetch(REDIRECT), "nothing listens any more");
		await assert.rejects(first.signIns.startSignIn(ANN), /reloading/);
		await assert.rejects(fetch(REDIRECT), "a late start left no listener");
		const second = microsoftStandIn(t, null, newTokenAnswer);
		await second.signIns.startSignIn(ANN);
		assert.equal((await fetch(REDIRECT)).status, 400, "another flow has the port");
	});

	it("takes the place of its own sign-in still waiting", async (t) => {
		const { accounts, signIns } = microsoftStandIn(t, null, newTokenAnswer);
		const left = new URL(await signIns.startSignIn(ANN)).searchParams.get("state");
		const page = new URL(await signIns.startSignIn(ANN)).searchParams.get("state");
		assert.equal((await fetch(`${REDIRECT}?code=mine&state=${left}`)).status, 400);
		assert.equal((await fetch(`${REDIRECT}?code=mine&state=${page}`)).status, 200);
		assert.deepEqual((await accounts.listAccounts()).accounts, [{ email: EMAIL, signedIn: true }]);
	});

	it("ends the one waiting for an account that went, and no other's", async (t) => {
		const { signIns } = microsoftStandIn(t, null, newTokenAnswer);
		await signIns.startSignIn(ANN);
		await signIns.cancelSignIn("leo@example.com");
		assert.equal((await fetch(REDIRECT)).status, 400, "it still waits");
		await signIns.cancelSignIn(EMAIL);
		await assert.rejects(fetch(REDIRECT), "nothing listens any more");
	});

	it("leaves a newer sign-in alone when the one before it can't be renewed", async (t) => {
		const refused = Promise.withResolvers<Response>();
		const asked = Promise.withResolvers<void>();
		const { signIns, store } = microsoftStandIn(t, Date.now(), () => {
			asked.resolve();
			return refused.promise;
		});
		const renewing = assert.rejects(signIns.accessToken(EMAIL), /signed out/);
		await asked.promise;
		const newer = { ...annSignIn(LATER), accessToken: "newer", refreshToken: "newer" };
		await store.keep(newer);
		refused.resolve(jsonAnswer({ error: "invalid_grant" }, 400));
		await renewing;
		assert.deepEqual(await store.read(EMAIL), newer);
	});

	it("refuses a state as long as its own but of other letters, and goes on waiting", async (t) => {
		const { signIns, sent } = microsoftStandIn(t, null, newTokenAnswer);
		const state = stateOf(await signIns.startSignIn(ANN));
		assert.equal(state.length, 22);
		const other = encodeURIComponent("é".repeat(state.length));
		assert.match(await rawAnswer(`/callback?code=mine&state=${other}`), /^HTTP\/1\.1 400 /);
		assert.equal(sent.length, 0);
		assert.match(await rawAnswer(`/callback?code=mine&state=${state}`), /^HTTP\/1\.1 200 /);
	});

	it("refuses an address that can't be read, and goes on waiting", async (t) => {
		const { signIns, sent } = microsoftStandIn(t, null, newTokenAnswer);
		const state = stateOf(await signIns.startSignIn(ANN));
		assert.match(await rawAnswer("//[invalid"), /^HTTP\/1\.1 400 /);
		assert.equal(sent.length, 0);
		assert.match(await rawAnswer(`/callback?code=mine&state=${state}`), /^HTTP\/1\.1 200 /);
	});

	it("uses the code once for two returns on sockets open already", async (t) => {
		const asked = Promise.withResolvers<void>();
		const tokens = Promise.withResolvers<Response>();
		let exchanges = 0;
		const { signIns, sent } = microsoftStandIn(t, null, () => {
			asked.resolve();
			// Only the first one waits: a second one would show at once.
			return ++exchanges === 1 ? tokens.promise : newTokenAnswer();
		});
		const address = `/callback?code=mine&state=${stateOf(await signIns.startSignIn(ANN))}`;
		// The second one's request is under way, only its last line missing, so closing the listener leaves it open.
		const second = await openRequest(address);
		const first = await openRequest(address);
		first.finish();
		await asked.promise;
		second.finish();
		assert.match(await second.answer, /^HTTP\/1\.1 400 /);
		tokens.resolve(newTokenAnswer());
		assert.match(await first.answer, /^HTTP\/1\.1 200 /);
		assert.equal(sent.length, 1);
	});
});

/** The state of the sign-in whose page at Microsoft is `page`. */
function stateOf(page: string): string {
	return new URL(page).searchParams.get("state") ?? "";
}

/** A request of `address` as it is written here, all sent but its last line: `fetch` would put the address right. */
async function openRequest(address: string) {
	const socket = connect(Number(new URL(REDIRECT).port), "localhost");
	await once(socket, "connect");
	const answer = text(socket);
	await new Promise((sent) => socket.write(`GET ${address} HTTP/1.1\r\nHost: localhost\r\n`, sent));
	return { answer, finish: () => void socket.write("\r\n") };
}

/** The listener's whole answer to `address`. */
async function rawAnswer(address: string): Promise<string> {
	const { answer, finish } = await openRequest(address);
	finish();
	return answer;
}
