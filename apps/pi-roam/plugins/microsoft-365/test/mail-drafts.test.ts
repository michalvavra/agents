// Drafts as people are shown them, and sending only what was approved.
// The server's own check of an approval, whatever the caller's gate did: only a person's whole answer sends, and once. The
// request's outcome and the drafts are stand-ins there, as no session raises a request answered so.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Ctx, JsonObject, PiRoamPrincipal, RequestId } from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf } from "@earendil-works/pi-roam/v1/server";
import type { SendAnswer, Sent } from "../contract.ts";
import type { GraphCall } from "../graph-client.ts";
import { createApprovedSend, createMailDrafts, type MailDrafts } from "../mail-drafts.ts";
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

// Ids of the case's own, minted here.
const APPROVAL = "approval-1" as RequestId;
const OTHER_APPROVAL = "approval-2" as RequestId;

const ANSWER: SendAnswer = {
	draft: "d",
	account: "ann@example.com",
	digest: "x",
	to: ["petr@example.com"],
	cc: [],
	bcc: [],
	subject: "Offer",
	text: "Hello",
};
const SENT: Sent = {
	account: "ann@example.com",
	to: ["petr@example.com"],
	cc: [],
	bcc: [],
	subject: "Offer",
	text: "Hello",
	edited: false,
};

/** Sends approvals settled as `outcome`; every mail that got as far as the drafts is kept, sent as `deliver` does. */
function approvalSetup(outcome: object, deliver: () => Promise<Sent> = async () => SENT) {
	const mails: SendAnswer[] = [];
	const drafts: Pick<MailDrafts, "sendApprovedDraft"> = {
		sendApprovedDraft: (mail) => {
			mails.push(mail);
			return deliver();
		},
	};
	const ctx = {
		get: async (type: unknown) => {
			assert.equal(type, RequestOutcomeOf);
			return { outcome: { watch: async () => ({ value: outcome, stop: async () => {} }) } };
		},
	};
	const sendApproved = createApprovedSend();
	return {
		mails,
		// All that a send reads of the drafts and of a call's context.
		send: (approval: RequestId) =>
			sendApproved(approval, drafts as MailDrafts, ctx as unknown as Ctx<PiRoamPrincipal>),
	};
}

const APPROVED = { kind: "resolved", result: ANSWER };

describe("createApprovedSend", () => {
	it("sends the mail a person answered with", async () => {
		const { mails, send } = approvalSetup(APPROVED);
		assert.deepEqual(await send(APPROVAL), SENT);
		assert.deepEqual(mails, [ANSWER]);
	});

	it("sends nothing without a person's yes, even beside a whole answer", async () => {
		for (const kind of ["declined", "expired", "closed"]) {
			const { mails, send } = approvalSetup({ kind, result: ANSWER });
			await assert.rejects(send(APPROVAL), /No person approved/, kind);
			assert.deepEqual(mails, []);
		}
	});

	it("sends nothing on an answer that is no whole mail", async () => {
		const { digest: _digest, ...withoutDigest } = ANSWER;
		for (const result of [undefined, null, { allow: true }, withoutDigest, { ...ANSWER, to: "petr@example.com" }]) {
			const { mails, send } = approvalSetup({ kind: "resolved", result });
			await assert.rejects(send(APPROVAL), /No person approved/, JSON.stringify(result));
			assert.deepEqual(mails, []);
		}
	});

	it("sends one mail for two calls at once", async () => {
		const delivered = Promise.withResolvers<Sent>();
		const { mails, send } = approvalSetup(APPROVED, () => delivered.promise);
		const both = Promise.allSettled([send(APPROVAL), send(APPROVAL)]);
		// Past both calls' reads of the outcome, the first mail still on its way.
		await new Promise((done) => setImmediate(done));
		assert.deepEqual(mails, [ANSWER]);
		delivered.resolve(SENT);
		assert.deepEqual(
			(await both).map(({ status }) => status),
			["fulfilled", "rejected"],
		);
	});

	it("sends one mail for two calls in a row, and another approval's beside it", async () => {
		const { mails, send } = approvalSetup(APPROVED);
		await send(APPROVAL);
		await assert.rejects(send(APPROVAL), /used already/);
		assert.equal(mails.length, 1);
		await send(OTHER_APPROVAL);
		assert.equal(mails.length, 2);
	});

	it("doesn't try again when nobody knows whether the mail went", async () => {
		const { mails, send } = approvalSetup(APPROVED, async () => {
			throw new Error("Microsoft didn't answer.");
		});
		await assert.rejects(send(APPROVAL), /didn't answer/);
		await assert.rejects(send(APPROVAL), /used already/);
		assert.equal(mails.length, 1);
	});
});
