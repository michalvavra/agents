// The server's own check of an approval, whatever the caller's gate did: only a person's whole answer sends, and once. The
// request's outcome and the drafts are stand-ins, as no session raises a request answered so.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Ctx, PiRoamPrincipal, RequestId } from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf } from "@earendil-works/pi-roam/v1/server";
import { createApprovedSend } from "../approved-send.ts";
import type { SendAnswer, Sent } from "../contract.ts";
import type { MailDrafts } from "../mail-drafts.ts";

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
function setup(outcome: object, deliver: () => Promise<Sent> = async () => SENT) {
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
		const { mails, send } = setup(APPROVED);
		assert.deepEqual(await send(APPROVAL), SENT);
		assert.deepEqual(mails, [ANSWER]);
	});

	it("sends nothing without a person's yes, even beside a whole answer", async () => {
		for (const kind of ["declined", "expired", "closed"]) {
			const { mails, send } = setup({ kind, result: ANSWER });
			await assert.rejects(send(APPROVAL), /No person approved/, kind);
			assert.deepEqual(mails, []);
		}
	});

	it("sends nothing on an answer that is no whole mail", async () => {
		const { digest: _digest, ...withoutDigest } = ANSWER;
		for (const result of [undefined, null, { allow: true }, withoutDigest, { ...ANSWER, to: "petr@example.com" }]) {
			const { mails, send } = setup({ kind: "resolved", result });
			await assert.rejects(send(APPROVAL), /No person approved/, JSON.stringify(result));
			assert.deepEqual(mails, []);
		}
	});

	it("sends one mail for two calls at once", async () => {
		const delivered = Promise.withResolvers<Sent>();
		const { mails, send } = setup(APPROVED, () => delivered.promise);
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
		const { mails, send } = setup(APPROVED);
		await send(APPROVAL);
		await assert.rejects(send(APPROVAL), /used already/);
		assert.equal(mails.length, 1);
		await send(OTHER_APPROVAL);
		assert.equal(mails.length, 2);
	});

	it("doesn't try again when nobody knows whether the mail went", async () => {
		const { mails, send } = setup(APPROVED, async () => {
			throw new Error("Microsoft didn't answer.");
		});
		await assert.rejects(send(APPROVAL), /didn't answer/);
		await assert.rejects(send(APPROVAL), /used already/);
		assert.equal(mails.length, 1);
	});
});
