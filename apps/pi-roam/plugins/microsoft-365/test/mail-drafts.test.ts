// Drafts as people are shown them, and sending only what was approved.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { JsonObject } from "@earendil-works/pi-roam/v1";
import type { GraphCall } from "../graph-client.ts";
import { createMailDrafts } from "../mail-drafts.ts";
import { annAnswer, REPLY_HTML } from "./mail-fixtures.ts";

const DRAFT = {
	id: "d",
	isDraft: true,
	subject: "Offer",
	toRecipients: [{ emailAddress: { name: "Petr", address: "petr@example.com" } }],
	ccRecipients: [],
	bccRecipients: [],
	body: { contentType: "html", content: REPLY_HTML },
};

/** A stand-in for Graph with one draft, and every change asked of it. */
function setup(draft: JsonObject = DRAFT) {
	const changes: GraphCall[] = [];
	const call = async (asked: GraphCall) => {
		if (asked.method !== "GET") {
			changes.push(asked);
			const status = asked.path.endsWith("/send") ? 202 : 200;
			return annAnswer({ id: "new", webLink: "https://outlook.test/new" }, status);
		}
		const attachments = { value: [{ id: "a", name: "offer.pdf", size: 2048 }] };
		return annAnswer(asked.path.endsWith("/attachments") ? attachments : draft);
	};
	return { changes, draft, drafts: createMailDrafts({ call }) };
}

describe("createMailDrafts", () => {
	it("shows a draft with the digest approvals still open were asked with", async () => {
		const { drafts } = setup({
			...DRAFT,
			from: { emailAddress: { address: "ann@example.com" } },
			replyTo: [{ emailAddress: { address: "desk@example.com" } }],
			ccRecipients: [{ emailAddress: { address: "eva@example.com" } }],
			bccRecipients: [{ emailAddress: { address: "leo@example.com" } }],
			body: { contentType: "html", content: "<div>Hello</div>" },
		});
		assert.deepEqual(await drafts.previewDraft("d", undefined), {
			draft: "d",
			account: "ann@example.com",
			// What version 0.3.3 gave for this draft: another one refuses every mail waiting for its answer.
			digest: "c32f1f175fc64b360309d6d505f1f00ddb6b2c5890258a4f998a28fd0e0d499a",
			from: "ann@example.com",
			replyTo: ["desk@example.com"],
			to: ["petr@example.com"],
			cc: ["eva@example.com"],
			bcc: ["leo@example.com"],
			subject: "Offer",
			text: "Hello",
			plain: true,
			quote: "",
			quoteCut: false,
			attachments: [{ name: "offer.pdf", size: 2048 }],
			link: "",
		});
	});

	it("sends an approved draft untouched when nothing was edited", async () => {
		const { drafts, changes } = setup();
		const preview = await drafts.previewDraft("d", undefined);
		assert.deepEqual([preview.to, preview.attachments], [["petr@example.com"], [{ name: "offer.pdf", size: 2048 }]]);
		const sent = await drafts.sendApprovedDraft(preview);
		assert.equal(sent.edited, false);
		assert.deepEqual(
			changes.map(({ method, path }) => `${method} ${path}`),
			["POST /me/messages/d/send"],
		);
	});

	it("sends the person's edits, and only those", async () => {
		const { drafts, changes } = setup();
		const preview = await drafts.previewDraft("d", undefined);
		await drafts.sendApprovedDraft({ ...preview, to: ["eva@example.com"], text: "Jinak." });
		const [patch, send] = changes;
		// The edits `sendApprovedDraft` builds: only objects with these two.
		const body = patch?.body as Record<string, { content: string }>;
		assert.deepEqual(Object.keys(body).sort(), ["body", "toRecipients"]);
		assert.match(body.body!.content, /<div>Jinak\.<\/div><hr[\s\S]*Original/);
		assert.equal(send?.path, "/me/messages/d/send");
	});

	it("sends nothing when the draft is not the one approved", async () => {
		for (const change of [
			{ bccRecipients: [{ emailAddress: { address: "leo@example.com" } }] },
			{ body: { content: REPLY_HTML.replace("Original", "Other") } },
			{ replyTo: [{ emailAddress: { address: "leo@example.com" } }] },
			{ isDraft: false },
		]) {
			const { drafts, changes, draft } = setup({ ...DRAFT });
			const preview = await drafts.previewDraft("d", undefined);
			Object.assign(draft, change);
			await assert.rejects(drafts.sendApprovedDraft(preview), /changed after|not a draft/);
			assert.equal(changes.length, 0);
		}
		const { drafts, changes } = setup();
		await assert.rejects(
			drafts.sendApprovedDraft({ ...(await drafts.previewDraft("d", undefined)), to: [] }),
			/no recipient/,
		);
		assert.equal(changes.length, 0);
	});
});
