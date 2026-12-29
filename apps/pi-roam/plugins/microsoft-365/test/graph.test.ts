// Graph calls and sign-ins against a stand-in for Microsoft: which addresses get a token, renewing one, the lists apps
// show, and the browser's return.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { accountList } from "../accounts.ts";
import { graph, graphUrl } from "../graph.ts";
import { type Fetch, signIns } from "../sign-in.ts";
import { memorySignIns } from "./memory-sign-ins.ts";

const EMAIL = "ann@example.com";
const REDIRECT = "http://localhost:53999/callback";

type Sent = { readonly url: string; readonly init: RequestInit };

/** A config with one account, signed in until `expiry` (`null`: signed out); every request is kept. */
function setup(t: TestContext, expiry: number | null, answer: (sent: Sent) => Response) {
	const base = mkdtempSync(join(tmpdir(), "ms365-"));
	t.after(() => rmSync(base, { recursive: true }));
	const account = { email: "Ann@Example.com", client_id: "client", tenant: "tenant", redirect_uri: REDIRECT };
	writeFileSync(join(base, "config.json"), JSON.stringify({ accounts: [account] }));
	const store = memorySignIns(
		expiry === null
			? []
			: [
					{
						email: EMAIL,
						clientId: "client",
						tenant: "tenant",
						scopes: ["Mail.Read"],
						accessToken: "old",
						refreshToken: "again",
						expiresAt: expiry,
					},
				],
	);
	const sent: Sent[] = [];
	const fetch: Fetch = async (url, init = {}) => {
		const one = { url: String(url), init };
		sent.push(one);
		return answer(one);
	};
	const accounts = accountList(store, base);
	const signing = signIns(store, fetch);
	t.after(() => signing.close());
	return { store, accounts, signing, sent, microsoft: graph(accounts, signing, fetch) };
}

const LATER = Date.now() + 3_600_000;
const json = (value: unknown, status = 200) => Response.json(value, { status });
const bearer = ({ init }: Sent) => new Headers(init.headers).get("Authorization");
const newToken = () => json({ access_token: "new", refresh_token: "next", expires_in: 3600 });

it("sends a token to Graph alone", () => {
	assert.equal(graphUrl("me/messages", { $top: "5" }).href, "https://graph.microsoft.com/v1.0/me/messages?%24top=5");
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

it("uses the only account, and an agent's own Authorization never stands", async (t) => {
	const { microsoft, sent } = setup(t, LATER, () => json({ ok: true }));
	const answer = await microsoft.call({ method: "GET", path: "/me", headers: { authorization: "Bearer mine" } });
	assert.deepEqual([answer.account, answer.status, answer.body], [EMAIL, 200, { ok: true }]);
	assert.equal(bearer(sent[0]!), "Bearer old");
	await assert.rejects(microsoft.call({ method: "GET", path: "/me", account: "leo@example.com" }), /not signed in/);
});

it("renews a sign-in about to run out once for calls side by side, and keeps it", async (t) => {
	const { microsoft, sent, store } = setup(t, Date.now(), ({ url }) =>
		url.includes("/token") ? newToken() : json({}),
	);
	await Promise.all([microsoft.call({ method: "GET", path: "/me" }), microsoft.call({ method: "GET", path: "/me" })]);
	assert.equal(sent.filter(({ url }) => url.includes("/token")).length, 1);
	const kept = await store.read(EMAIL);
	assert.deepEqual([kept?.accessToken, kept?.refreshToken], ["new", "next"]);
});

it("renews after a 401 once, and says to sign in when Microsoft ended it", async (t) => {
	const renewed = setup(t, LATER, (one) =>
		one.url.includes("/token") ? newToken() : json({}, bearer(one) === "Bearer new" ? 200 : 401),
	);
	assert.equal((await renewed.microsoft.call({ method: "GET", path: "/me" })).status, 200);
	const ended = setup(t, Date.now(), () => json({ error: "invalid_grant", error_description: "secret words" }, 400));
	await assert.rejects(ended.microsoft.call({ method: "GET", path: "/me" }), (error: Error) => {
		assert.match(error.message, /signed out/);
		assert.doesNotMatch(error.message, /secret words/);
		return true;
	});
	assert.deepEqual((await ended.accounts.list()).accounts, [{ email: EMAIL, signedIn: false }]);
});

it("lists unread mail and events for apps, only https links among them", async (t) => {
	const { microsoft, sent } = setup(t, LATER, ({ url }) =>
		url.includes("calendarView")
			? json({
					value: [
						{
							id: "e",
							subject: "Standup",
							start: { dateTime: "2026-12-26T09:00:00.0000000" },
							end: { dateTime: "2026-12-26T09:15:00.0000000" },
							onlineMeeting: { joinUrl: "javascript:alert(1)" },
						},
						{ id: "x", subject: "Off", isCancelled: true },
					],
				})
			: json({
					value: [
						{
							id: "m",
							subject: "Hi",
							from: { emailAddress: { address: "leo@example.com" } },
							webLink: "https://o/1",
						},
					],
					"@odata.nextLink": "https://graph.microsoft.com/next",
				}),
	);
	const mail = await microsoft.unreadMail(1);
	assert.ok(mail.kind === "mail" && mail.more);
	assert.deepEqual([mail.rows[0]?.from, mail.rows[0]?.link], ["leo@example.com", "https://o/1"]);
	assert.equal(new URL(sent[0]!.url).searchParams.get("$skip"), "10");
	const events = await microsoft.events("2026-12-26T00:00:00Z", "2026-12-27T00:00:00Z");
	assert.ok(events.kind === "events" && events.rows.length === 1);
	assert.deepEqual([events.rows[0]?.start, events.rows[0]?.joinLink], ["2026-12-26T09:00:00Z", ""]);
	assert.deepEqual(await setup(t, null, () => json({})).microsoft.unreadMail(0), { kind: "signIn" });
});

it("signs in through the browser's return, taking only the one it started", async (t) => {
	const { signing, accounts, sent } = setup(t, null, newToken);
	const [account] = (await accounts.readConfig()).accounts;
	const page = new URL(await signing.start(account!));
	assert.equal(page.origin, "https://login.microsoftonline.com");
	assert.equal(page.searchParams.get("code_challenge_method"), "S256");
	assert.equal((await fetch(`${REDIRECT}?code=stolen&state=other`)).status, 400);
	assert.equal(sent.length, 0, "another state's code goes nowhere");
	assert.equal((await fetch(`${REDIRECT}?code=mine&state=${page.searchParams.get("state")}`)).status, 200);
	assert.match(String(sent[0]?.init.body), /code_verifier=/);
	assert.deepEqual((await accounts.list()).accounts, [{ email: EMAIL, signedIn: true }]);
	await assert.rejects(fetch(REDIRECT), "nothing listens any more");
});
