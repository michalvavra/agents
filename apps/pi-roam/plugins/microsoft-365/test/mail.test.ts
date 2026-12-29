// Drafts as people read and edit them, and sending only what was approved.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Graph, GraphCall } from "../graph.ts";
import { mail } from "../mail.ts";
import { htmlToText, mailText, readBody, textToHtml, withText } from "../mail-text.ts";

const REPLY =
	'<html><head><style>p{color:red}</style></head><body dir="ltr"><div>Ahoj Petře,<br>posílám.</div>' +
	'<hr tabindex="-1"><div id="divRplyFwdMsg"><b>From:</b> Petr</div><div>Original <a href="https://x.test/">here</a></div></body></html>';

const DRAFT = {
	id: "d",
	isDraft: true,
	subject: "Offer",
	toRecipients: [{ emailAddress: { name: "Petr", address: "petr@example.com" } }],
	ccRecipients: [],
	bccRecipients: [],
	body: { contentType: "html", content: REPLY },
};

/** A stand-in for Graph with one draft, and every change asked of it. */
function setup(draft: Record<string, unknown> = DRAFT) {
	const changes: GraphCall[] = [];
	const call = async (asked: GraphCall) => {
		const answer = (body: unknown, status = 200) =>
			({ account: "ann@example.com", status, headers: {}, bodyEncoding: "json", body }) as never;
		if (asked.method !== "GET") {
			changes.push(asked);
			return answer({ id: "new", webLink: "https://outlook.test/new" }, asked.path.endsWith("/send") ? 202 : 200);
		}
		return answer(
			asked.path.endsWith("/attachments") ? { value: [{ id: "a", name: "offer.pdf", size: 2048 }] } : draft,
		);
	};
	return { changes, draft, mail: mail({ call } as unknown as Graph) };
}

it("reads the words above a quote, and keeps the quote under new ones", () => {
	const body = readBody(REPLY);
	assert.deepEqual([body.text, body.plain], ["Ahoj Petře,\nposílám.", true]);
	assert.match(body.quote, /From: Petr\nOriginal here \(https:\/\/x\.test\/\)/);
	const edited = withText(REPLY, "Dobrý den <b>");
	assert.equal(readBody(edited).text, "Dobrý den <b>");
	assert.equal(readBody(edited).quote, body.quote);
	assert.ok(edited.startsWith('<html><head><style>p{color:red}</style></head><body dir="ltr"><div>Dobrý'));
});

it("gives text back as it was written", () => {
	for (const text of ["One\n\nTwo & <three>", "a  b", "&amp; stays", "Čau\nřízku"]) {
		assert.equal(htmlToText(textToHtml(text)), text);
		assert.equal(readBody(`<html><body>${textToHtml(text)}</body></html>`).plain, true);
	}
});

it("says when an edit would lose formatting, or something may be hidden", () => {
	for (const html of [
		"<div>See <b>this</b></div>",
		'<div><a href="https://x.test">x</a></div>',
		'<div style="display:none">hidden</div>',
		"<div>x</div><!-- hidden -->",
		"<table><tr><td>x</td></tr></table>",
	]) {
		assert.equal(readBody(html).plain, false, html);
	}
	assert.match(readBody('<div style="display:none">hidden</div>').text, /hidden/);
});

it("sends an approved draft untouched when nothing was edited", async () => {
	const { mail, changes } = setup();
	const preview = await mail.preview("d", undefined);
	assert.deepEqual([preview.to, preview.attachments], [["petr@example.com"], [{ name: "offer.pdf", size: 2048 }]]);
	const sent = await mail.send(preview);
	assert.equal(sent.edited, false);
	assert.deepEqual(
		changes.map(({ method, path }) => `${method} ${path}`),
		["POST /me/messages/d/send"],
	);
});

it("sends the person's edits, and only those", async () => {
	const { mail, changes } = setup();
	const preview = await mail.preview("d", undefined);
	await mail.send({ ...preview, to: ["eva@example.com"], text: "Jinak." });
	const [patch, send] = changes;
	const body = patch?.body as Record<string, { content: string }>;
	assert.deepEqual(Object.keys(body).sort(), ["body", "toRecipients"]);
	assert.match(body.body!.content, /<div>Jinak\.<\/div><hr[\s\S]*Original/);
	assert.equal(send?.path, "/me/messages/d/send");
});

it("sends nothing when the draft is not the one approved", async () => {
	for (const change of [
		{ bccRecipients: [{ emailAddress: { address: "leo@example.com" } }] },
		{ body: { content: REPLY.replace("Original", "Other") } },
		{ replyTo: [{ emailAddress: { address: "leo@example.com" } }] },
		{ isDraft: false },
	]) {
		const { mail, changes, draft } = setup({ ...DRAFT });
		const preview = await mail.preview("d", undefined);
		Object.assign(draft, change);
		await assert.rejects(mail.send(preview), /changed after|not a draft/);
		assert.equal(changes.length, 0);
	}
	const { mail, changes } = setup();
	await assert.rejects(mail.send({ ...(await mail.preview("d", undefined)), to: [] }), /no recipient/);
	assert.equal(changes.length, 0);
});

it("searches with Outlook's words, a quote among them kept inside", async () => {
	const asked: GraphCall[] = [];
	const call = async (one: GraphCall) => {
		asked.push(one);
		return {
			account: "ann@example.com",
			status: 200,
			headers: {},
			bodyEncoding: "json",
			body: { value: [] },
		} as never;
	};
	const { search } = mail({ call } as unknown as Graph);
	await search({ query: 'from:petr "big offer"' });
	assert.equal(asked[0]?.query?.$search, '"from:petr \\"big offer\\""');
	assert.equal(asked[0]?.query?.$orderby, undefined);
	await search({ folder: "inbox", unread: true });
	assert.equal(asked[1]?.path, "/me/mailFolders/inbox/messages");
	assert.match(asked[1]?.query?.$filter ?? "", /isRead eq false/);
});

it("gives what new mails say in the one call", async () => {
	const asked: GraphCall[] = [];
	const long = `<div>${"word ".repeat(5000)}</div>`;
	const value = [
		{ id: "1", receivedDateTime: "2026-12-26T10:00:00Z", isRead: false, uniqueBody: { content: "<p>Ahoj</p>" } },
		{ id: "2", receivedDateTime: "2026-12-26T09:00:00Z", isRead: false, uniqueBody: { content: long } },
		{ id: "3", receivedDateTime: "2026-12-26T01:00:00Z", isRead: false, uniqueBody: { content: "" } },
	];
	const call = async (one: GraphCall) => {
		asked.push(one);
		return { account: "ann@example.com", status: 200, headers: {}, bodyEncoding: "json", body: { value } } as never;
	};
	const { search } = mail({ call } as unknown as Graph);
	const since = "2026-12-26T08:00:00+01:00";
	const { rows } = await search({ folder: "inbox", unread: true, texts: true, since });
	assert.equal(asked.length, 1);
	assert.match(asked[0]?.query?.$select ?? "", /uniqueBody/);
	assert.equal(asked[0]?.query?.$filter, "receivedDateTime ge 2026-12-26T07:00:00.000Z and isRead eq false");
	assert.deepEqual(
		rows.map(({ id, text, cut, link }) => [id, text?.slice(0, 4), cut, link]),
		[
			["1", "Ahoj", undefined, undefined],
			["2", "word", true, undefined],
		],
	);
	await search({ query: "from:petr", since });
	assert.equal(asked[1]?.query?.$search, '"from:petr received>=2026-12-26"');
	await assert.rejects(search({ since: "yesterday!" }), /not a date/);
});

it("leaves out what only a newsletter's layout needs", () => {
	const html = '<p>Hi\u200c\u034f\u200c \u00a0 there</p><p><a href="https://track.test/abcdef">Shop</a></p>';
	assert.equal(mailText(html), "Hi there\nShop");
});
