// What a search asks of Graph, and what it gives of each mail.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { GraphCall } from "../graph-client.ts";
import { createMailSearch } from "../mail-search.ts";
import { annAnswer } from "./mail-fixtures.ts";

describe("createMailSearch", () => {
	it("searches with Outlook's words, a quote among them kept inside", async () => {
		const asked: GraphCall[] = [];
		const call = async (one: GraphCall) => {
			asked.push(one);
			return annAnswer({ value: [] });
		};
		const { searchMail } = createMailSearch({ call });
		await searchMail({ query: 'from:petr "big offer"' });
		assert.equal(asked[0]?.query?.$search, '"from:petr \\"big offer\\""');
		assert.equal(asked[0]?.query?.$orderby, undefined);
		await searchMail({ folder: "inbox", unread: true });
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
			return annAnswer({ value });
		};
		const { searchMail } = createMailSearch({ call });
		const since = "2026-12-26T08:00:00+01:00";
		const { rows } = await searchMail({ folder: "inbox", unread: true, texts: true, since });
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
		await searchMail({ query: "from:petr", since });
		assert.equal(asked[1]?.query?.$search, '"from:petr received>=2026-12-26"');
		await assert.rejects(searchMail({ since: "yesterday!" }), /not a date/);
	});
});
