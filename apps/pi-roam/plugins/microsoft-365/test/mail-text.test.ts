// A mail's HTML as people and agents read it, and back: pure functions.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { htmlToText, readDraftBody, receivedMailText, replaceDraftText, textToHtml } from "../mail-text.ts";
import { REPLY_HTML } from "./mail-fixtures.ts";

describe("readDraftBody", () => {
	it("reads the words above a quote, and keeps the quote under new ones", () => {
		const body = readDraftBody(REPLY_HTML);
		assert.deepEqual([body.text, body.plain], ["Ahoj Petře,\nposílám.", true]);
		assert.match(body.quote, /From: Petr\nOriginal here \(https:\/\/x\.test\/\)/);
		const edited = replaceDraftText(REPLY_HTML, "Dobrý den <b>");
		assert.equal(readDraftBody(edited).text, "Dobrý den <b>");
		assert.equal(readDraftBody(edited).quote, body.quote);
		assert.ok(edited.startsWith('<html><head><style>p{color:red}</style></head><body dir="ltr"><div>Dobrý'));
	});

	it("gives text back as it was written", () => {
		for (const text of ["One\n\nTwo & <three>", "a  b", "&amp; stays", "Čau\nřízku"]) {
			assert.equal(htmlToText(textToHtml(text)), text);
			assert.equal(readDraftBody(`<html><body>${textToHtml(text)}</body></html>`).plain, true);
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
			assert.equal(readDraftBody(html).plain, false, html);
		}
		assert.match(readDraftBody('<div style="display:none">hidden</div>').text, /hidden/);
	});
});

describe("receivedMailText", () => {
	it("leaves out what only a newsletter's layout needs", () => {
		const html = '<p>Hi\u200c\u034f\u200c \u00a0 there</p><p><a href="https://track.test/abcdef">Shop</a></p>';
		assert.equal(receivedMailText(html), "Hi there\nShop");
	});
});
