// Graph calls against a stand-in for Microsoft: which addresses get a token, and when one is renewed. Calls on a
// mailbox take turns, and one Microsoft had no room for is made again.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createAccountQueue, graphUrl, retryWhileThrottled } from "../graph-client.ts";
import { bearerOf, EMAIL, jsonAnswer, LATER, microsoftStandIn, newTokenAnswer } from "./microsoft-stand-in.ts";

describe("graphUrl", () => {
	it("sends a token to Graph alone", () => {
		assert.equal(
			graphUrl("me/messages", { $top: "5" }).href,
			"https://graph.microsoft.com/v1.0/me/messages?%24top=5",
		);
		assert.equal(graphUrl("/beta/me").pathname, "/beta/me");
		assert.equal(graphUrl("https://graph.microsoft.com/v1.0/me?$skip=10").searchParams.get("$skip"), "10");
		for (const other of [
			"https://evil.test/me",
			"http://graph.microsoft.com/me",
			"https://graph.microsoft.com.evil.test/",
			"https://graph.microsoft.com@evil.test/",
		]) {
			assert.throws(() => graphUrl(other), /Only https:\/\/graph/, other);
		}
		assert.equal(graphUrl("//evil.test/me").origin, "https://graph.microsoft.com");
	});
});

describe("createGraphClient", () => {
	it("uses the only account, and an agent's own Authorization never stands", async (t) => {
		const { graph, sent } = microsoftStandIn(t, LATER, () => jsonAnswer({ ok: true }));
		const answer = await graph.call({ method: "GET", path: "/me", headers: { authorization: "Bearer mine" } });
		assert.deepEqual([answer.account, answer.status, answer.body], [EMAIL, 200, { ok: true }]);
		assert.equal(bearerOf(sent[0]!), "Bearer old");
		await assert.rejects(graph.call({ method: "GET", path: "/me", account: "leo@example.com" }), /not signed in/);
	});

	it("renews a sign-in about to run out once for calls side by side, and keeps it", async (t) => {
		const { graph, sent, store } = microsoftStandIn(t, Date.now(), ({ url }) =>
			url.includes("/token") ? newTokenAnswer() : jsonAnswer({}),
		);
		await Promise.all([graph.call({ method: "GET", path: "/me" }), graph.call({ method: "GET", path: "/me" })]);
		assert.equal(sent.filter(({ url }) => url.includes("/token")).length, 1);
		const kept = await store.read(EMAIL);
		assert.deepEqual([kept?.accessToken, kept?.refreshToken], ["new", "next"]);
	});

	it("renews after a 401 once, and says to sign in when Microsoft ended it", async (t) => {
		const renewed = microsoftStandIn(t, LATER, (one) =>
			one.url.includes("/token") ? newTokenAnswer() : jsonAnswer({}, bearerOf(one) === "Bearer new" ? 200 : 401),
		);
		assert.equal((await renewed.graph.call({ method: "GET", path: "/me" })).status, 200);
		const ended = microsoftStandIn(t, Date.now(), () =>
			jsonAnswer({ error: "invalid_grant", error_description: "secret words" }, 400),
		);
		await assert.rejects(ended.graph.call({ method: "GET", path: "/me" }), (error: Error) => {
			assert.match(error.message, /signed out/);
			assert.doesNotMatch(error.message, /secret words/);
			return true;
		});
		assert.deepEqual((await ended.accounts.listAccounts()).accounts, [{ email: EMAIL, signedIn: false }]);
	});
});

describe("createAccountQueue", () => {
	it("runs at most three at once for an account, all of them in the end, a failed one too", async () => {
		const inTurn = createAccountQueue();
		let now = 0;
		let most = 0;
		const work = (fails: boolean) => async () => {
			most = Math.max(most, ++now);
			await new Promise((done) => setImmediate(done));
			now--;
			if (fails) throw new Error("no");
			return 1;
		};
		const all = Array.from({ length: 20 }, (_none, index) => inTurn("ann", work(index % 4 === 0)));
		const settled = await Promise.allSettled(all);
		assert.equal(settled.filter(({ status }) => status === "fulfilled").length, 15);
		assert.deepEqual([most, now], [3, 0]);
		assert.equal(await inTurn("ann", work(false)), 1, "its places are free again");
	});
});

describe("retryWhileThrottled", () => {
	it("asks again only while Microsoft has no room, and gives up in the end", async () => {
		const answers = [429, 429, 202];
		const busy = (status: number) => new Response(null, { status, headers: { "retry-after": "0.001" } });
		assert.equal((await retryWhileThrottled(async () => busy(answers.shift()!))).status, 202);
		for (const [status, times] of [
			[500, 1],
			[429, 4],
		] as const) {
			let sent = 0;
			const answer = await retryWhileThrottled(async () => {
				sent++;
				return busy(status);
			});
			assert.deepEqual([answer.status, sent], [status, times]);
		}
	});
});
