// The mail to approve, in a real browser: the card sends it as it is, the full form sends the person's edits.
// roam-test: server shared/page-server.ts

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { SendAnswer, SendPreview } from "../contract.ts";
import { SendForm } from "../send-form.tsx";

const INPUT: SendPreview = {
	draft: "d",
	account: "ann@example.com",
	digest: "x",
	from: "ann@example.com",
	replyTo: [],
	to: ["petr@example.com"],
	cc: ["eva@example.com"],
	bcc: [],
	subject: "Offer",
	text: "Ahoj Petře,\n\nposílám nabídku.",
	plain: true,
	quote: "From: Petr\nCan you send it?",
	quoteCut: false,
	attachments: [{ name: "offer.pdf", size: 204_800 }],
	link: "https://outlook.office.com/mail/d",
};

type Props = Parameters<typeof SendForm>[0];

function form(answers: SendAnswer[], props: Partial<Props>) {
	// What the form reads; the request around it needs a server.
	const all = {
		input: INPUT,
		canAnswer: true,
		compact: false,
		pending: false,
		failed: false,
		refreshing: false,
		status: "open",
		mine: undefined,
		openSheet: () => {},
		answer: async (value: SendAnswer) => void answers.push(value),
		decline: async () => {},
		...props,
	};
	return <SendForm {...(all as unknown as Props)} />;
}

describe("SendForm", () => {
	it("sends the mail as it is from the conversation", async () => {
		const page = await componentPage();
		const answers: SendAnswer[] = [];
		page.render(form(answers, { compact: true }));
		await page.screen.findByText("petr@example.com");
		await page.screen.findByText(/offer\.pdf \(200 KB\)/);
		await page.user.click(await page.screen.findByRole("button", { name: "Send" }));
		const { draft, account, digest, to, cc, bcc, subject, text } = INPUT;
		assert.deepEqual(answers, [{ draft, account, digest, to, cc, bcc, subject, text }]);
	});

	it("sends what the person changed, once every address is one", async () => {
		const page = await componentPage();
		const answers: SendAnswer[] = [];
		page.render(form(answers, {}));
		const to = await page.screen.findByLabelText("To");
		await page.user.type(to, ", leo");
		await page.user.click(await page.screen.findByRole("button", { name: "Send" }));
		await page.screen.findByText('"leo" is not an email address.');
		assert.equal(answers.length, 0);
		await page.user.type(to, "@example.com");
		await page.user.type(await page.screen.findByLabelText("Message"), " Díky.");
		await page.user.click(await page.screen.findByRole("button", { name: "Send" }));
		assert.deepEqual(answers[0]?.to, ["petr@example.com", "leo@example.com"]);
		assert.match(answers[0]?.text ?? "", /nabídku\. Díky\.$/);
	});

	it("offers no edit of formatted text, and nothing once settled", async () => {
		const page = await componentPage();
		page.render(form([], { input: { ...INPUT, plain: false } }));
		await page.screen.findByText(/formatting that can't be shown/);
		assert.ok(page.screen.queryByLabelText("Message") === null);
		page.render(form([], { canAnswer: false, status: "resolved", mine: { ...INPUT, subject: "Changed" } }));
		await page.screen.findByText("Changed");
		assert.ok(page.screen.queryByRole("button", { name: "Send" }) === null);
	});
});
