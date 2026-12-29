// Signing in against a stand-in for Microsoft: the browser's return, and the port its listener holds.

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { EMAIL, microsoftStandIn, newTokenAnswer, REDIRECT } from "./microsoft-stand-in.ts";

/** Ann, signed out, with what signs her in. */
async function signedOutAnn(t: TestContext) {
	const standIn = microsoftStandIn(t, null, newTokenAnswer);
	const [account] = (await standIn.accounts.readAccounts()).accounts;
	assert.ok(account);
	return { ...standIn, account };
}

describe("createSignInFlow", () => {
	it("signs in through the browser's return, taking only the one it started", async (t) => {
		const { signIns, accounts, sent } = microsoftStandIn(t, null, newTokenAnswer);
		const [account] = (await accounts.readAccounts()).accounts;
		const page = new URL(await signIns.startSignIn(account!));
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
		const first = await signedOutAnn(t);
		await first.signIns.startSignIn(first.account);
		assert.equal((await fetch(REDIRECT)).status, 400, "it listens");
		await first.signIns.close();
		await assert.rejects(fetch(REDIRECT), "nothing listens any more");
		await assert.rejects(first.signIns.startSignIn(first.account), /reloading/);
		await assert.rejects(fetch(REDIRECT), "a late start left no listener");
		const second = await signedOutAnn(t);
		await second.signIns.startSignIn(second.account);
		assert.equal((await fetch(REDIRECT)).status, 400, "another flow has the port");
	});

	it("takes the place of its own sign-in still waiting", async (t) => {
		const { account, accounts, signIns } = await signedOutAnn(t);
		const left = new URL(await signIns.startSignIn(account)).searchParams.get("state");
		const page = new URL(await signIns.startSignIn(account)).searchParams.get("state");
		assert.equal((await fetch(`${REDIRECT}?code=mine&state=${left}`)).status, 400);
		assert.equal((await fetch(`${REDIRECT}?code=mine&state=${page}`)).status, 200);
		assert.deepEqual((await accounts.listAccounts()).accounts, [{ email: EMAIL, signedIn: true }]);
	});
});
