// Signing in against a stand-in for Microsoft: the browser's return, and the port its listener holds.

import assert from "node:assert/strict";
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
});
