// Drafts for agents, and sending the one a person approved, with their edits. A draft is known by a digest of all of it:
// one that changed after the person saw it is never sent. The server reads the person's answer from the request itself, so
// nothing a caller says stands in for it, and one approval is one attempt: whatever came of it, the next mail needs a
// person again.

import { createHash } from "node:crypto";
import { checkValue, type Ctx, type PiRoamPrincipal, type RequestId, until } from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf } from "@earendil-works/pi-roam/v1/server";
import { type DraftMade, type NewDraft, type ReplyDraft, SendAnswer, type SendPreview, type Sent } from "./contract.ts";
import { acceptedGraphBody, type GraphClient, graphMessagePath, runGraphCall } from "./graph-client.ts";
import { graphRecord, graphRecords, graphText, httpsLink, recipientAddress, recipientAddresses } from "./graph-json.ts";
import { readDraftBody, replaceDraftText, textToHtml } from "./mail-text.ts";
import { MAIL_QUOTE_CHARS_MAX, MAIL_RECIPIENTS_MAX, MAIL_TEXT_CHARS_MAX } from "./own.ts";

const DRAFT_FIELDS = "id,isDraft,subject,from,replyTo,toRecipients,ccRecipients,bccRecipients,body,webLink";
const ATTACHMENT_FIELDS = "id,name,size,lastModifiedDateTime";
const ATTACHMENTS_MAX = 100;
/** Asks for a mail as it is, nothing taken out: what a person approves is what goes. */
const WHOLE_HTML = { Prefer: "outlook.allow-unsafe-html" };

/** Drafts through `graph`. */
export function createMailDrafts(graph: GraphClient) {
	/** A draft as it stands: what a person is shown, and its HTML. */
	const readDraft = async (draft: string, named: string | undefined, signal?: AbortSignal) => {
		const path = graphMessagePath(draft);
		const { account, body: message } = await runGraphCall(
			graph,
			{ method: "GET", path, query: { $select: DRAFT_FIELDS }, headers: WHOLE_HTML, account: named },
			signal,
		);
		if (message.isDraft !== true) throw new Error("This mail is not a draft: it was sent or received already.");
		const query = { $select: ATTACHMENT_FIELDS, $top: String(ATTACHMENTS_MAX) };
		const listed = await runGraphCall(graph, { method: "GET", path: `${path}/attachments`, query, account }, signal);
		if (listed.body["@odata.nextLink"] !== undefined) throw new Error("This draft has too many attachments to show.");
		const attachments = graphRecords(listed.body.value);
		const html = graphText(graphRecord(message.body).content);
		const { text, plain, quote } = readDraftBody(html);
		const to = recipientAddresses(message.toRecipients);
		const cc = recipientAddresses(message.ccRecipients);
		const bcc = recipientAddresses(message.bccRecipients);
		if (text.length > MAIL_TEXT_CHARS_MAX) {
			throw new Error(`This mail is too long to show a person whole (${text.length} characters).`);
		}
		if (to.length + cc.length + bcc.length > MAIL_RECIPIENTS_MAX) {
			throw new Error(`This mail has more than ${MAIL_RECIPIENTS_MAX} recipients.`);
		}
		const from = recipientAddress(message.from) || account;
		const replyTo = recipientAddresses(message.replyTo);
		const subject = graphText(message.subject);
		// These fields in this order: another list is another digest, and every approval still open would be refused.
		const seen = [from, replyTo, to, cc, bcc, subject, html, attachments];
		const preview: SendPreview = {
			draft,
			account,
			digest: createHash("sha256").update(JSON.stringify(seen)).digest("hex"),
			from,
			replyTo,
			to,
			cc,
			bcc,
			subject,
			text,
			plain,
			quote: quote.slice(0, MAIL_QUOTE_CHARS_MAX),
			quoteCut: quote.length > MAIL_QUOTE_CHARS_MAX,
			attachments: attachments.map(({ name, size }) => ({ name: graphText(name), size: Number(size) || 0 })),
			link: httpsLink(message.webLink),
		};
		return { preview, html };
	};

	return {
		/** Saves a new mail in Drafts. */
		async draftMail(mail: NewDraft, signal?: AbortSignal): Promise<DraftMade> {
			const { to, cc, bcc, subject, text, account } = mail;
			const made = await runGraphCall(
				graph,
				{
					method: "POST",
					path: "/me/messages",
					body: {
						subject,
						toRecipients: graphRecipients(to),
						ccRecipients: graphRecipients(cc ?? []),
						bccRecipients: graphRecipients(bcc ?? []),
						body: htmlBody(textToHtml(text)),
					},
					account,
				},
				signal,
			);
			return draftMadeOf(made);
		},

		/** Saves a reply in Drafts, the mail it answers quoted below. */
		async draftReply({ message, text, all, account: named }: ReplyDraft, signal?: AbortSignal): Promise<DraftMade> {
			const create = all === true ? "createReplyAll" : "createReply";
			const made = await runGraphCall(
				graph,
				{ method: "POST", path: `${graphMessagePath(message)}/${create}`, account: named },
				signal,
			);
			const reply = draftMadeOf(made);
			const { account } = reply;
			const path = graphMessagePath(reply.draft);
			try {
				const { body } = await runGraphCall(
					graph,
					{ method: "GET", path, query: { $select: "body" }, headers: WHOLE_HTML, account },
					signal,
				);
				const content = replaceDraftText(graphText(graphRecord(body.body).content), text);
				await runGraphCall(graph, { method: "PATCH", path, body: { body: htmlBody(content) }, account }, signal);
			} catch (error) {
				// No empty reply is left in Drafts; without the caller's signal, which may be why it failed.
				await graph.call({ method: "DELETE", path, account }).catch(() => undefined);
				throw error;
			}
			return reply;
		},

		/** The draft as a person is shown it before it goes. */
		previewDraft: async (draft: string, account: string | undefined, signal?: AbortSignal): Promise<SendPreview> =>
			(await readDraft(draft, account, signal)).preview,

		/**
		 * Sends the draft a person approved, as they left it; refused when the draft is no longer the one they saw. It
		 * takes no signal: a send stopped half way could have gone.
		 */
		async sendApprovedDraft(approved: SendAnswer): Promise<Sent> {
			const { draft, account, to, cc, bcc, subject, text } = approved;
			const { preview, html } = await readDraft(draft, account);
			if (preview.digest !== approved.digest) {
				throw new Error("The draft changed after a person approved it. Nothing was sent: ask again.");
			}
			if (to.length + cc.length + bcc.length === 0) throw new Error("This mail has no recipient.");
			if (text !== preview.text && !preview.plain) {
				throw new Error("This mail's text can only be edited in Outlook.");
			}
			const edits = {
				...(isSameList(to, preview.to) ? {} : { toRecipients: graphRecipients(to) }),
				...(isSameList(cc, preview.cc) ? {} : { ccRecipients: graphRecipients(cc) }),
				...(isSameList(bcc, preview.bcc) ? {} : { bccRecipients: graphRecipients(bcc) }),
				...(subject === preview.subject ? {} : { subject }),
				...(text === preview.text ? {} : { body: htmlBody(replaceDraftText(html, text)) }),
			};
			const path = graphMessagePath(draft);
			const edited = Object.keys(edits).length > 0;
			if (edited) await runGraphCall(graph, { method: "PATCH", path, body: edits, account });
			const answer = await graph.call({ method: "POST", path: `${path}/send`, account }).catch(() => {
				throw new Error(
					"Microsoft didn't answer. The mail may have been sent: check Sent Items before trying again.",
				);
			});
			acceptedGraphBody(answer);
			return { account, to, cc, bcc, subject, text, edited };
		},
	};
}

/** A connection's drafts (`createMailDrafts`). */
export type MailDrafts = ReturnType<typeof createMailDrafts>;

/** Sends the mail that request `approval` was answered with, through `drafts`. */
export type ApprovedSend = (approval: RequestId, drafts: MailDrafts, ctx: Ctx<PiRoamPrincipal>) => Promise<Sent>;

/** One `ApprovedSend` for all connections, which remembers the approvals it used for as long as it lives. */
export function createApprovedSend(): ApprovedSend {
	// Never taken out again, a failed one neither: a send Microsoft didn't answer may have gone.
	const used = new Set<RequestId>();
	return async (approval, drafts, ctx) => {
		const { outcome } = await ctx.get(RequestOutcomeOf, { request: approval });
		const settled = await until(outcome, () => true, ctx);
		if (settled.kind !== "resolved" || checkValue(SendAnswer, settled.result) !== undefined) {
			throw new Error("No person approved sending this mail.");
		}
		// Nothing waits between the look and the mark: of two calls side by side, one gets through.
		if (used.has(approval)) {
			throw new Error("This approval was used already. Check Sent Items, and ask again if the mail isn't there.");
		}
		used.add(approval);
		// `checkValue` just above found it to be one.
		return drafts.sendApprovedDraft(settled.result as SendAnswer);
	};
}

function draftMadeOf({ account, body }: { account: string; body: Record<string, unknown> }): DraftMade {
	return { account, draft: graphText(body.id), link: httpsLink(body.webLink) };
}

function htmlBody(content: string) {
	return { contentType: "HTML", content };
}

function graphRecipients(emails: readonly string[]) {
	return emails.map((address) => ({ emailAddress: { address } }));
}

function isSameList(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((one, index) => one === b[index]);
}
