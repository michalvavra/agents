// Mail for agents: finding and reading it, writing drafts, and sending the draft a person approved, with their edits.
import { createHash } from "node:crypto";
import {
	type DraftMade,
	type FoundMail,
	type MailSearch,
	type NewDraft,
	QUOTE_CHARS_MAX,
	RECIPIENTS_MAX,
	type ReplyDraft,
	type SendAnswer,
	type SendPreview,
	type Sent,
	TEXT_CHARS_MAX,
	type Thread,
} from "./contract.ts";
import { type Graph, httpsLink, record, records, succeeded, words } from "./graph.ts";
import { htmlToText, mailText, readBody, textToHtml, withText } from "./mail-text.ts";

const FOUND = "id,subject,from,toRecipients,receivedDateTime,isRead,isDraft,hasAttachments";
const DRAFT = "id,isDraft,subject,from,replyTo,toRecipients,ccRecipients,bccRecipients,body,webLink";
const THREAD_MAX = 50;
/** The texts of one search together, shared evenly, within what one mail may take. */
const TEXTS_CHARS = 24_000;
const TEXT_CHARS = { min: 1_500, max: 8_000 };
const ATTACHMENTS_MAX = 100;
/** A mail as it is, nothing taken out: what a person approves is what goes. */
const WHOLE = { Prefer: "outlook.allow-unsafe-html" };

export function mail(graph: Graph) {
	/** Graph's answer for a call as `account`; throws Microsoft's words when it refused. */
	const run = async (call: Parameters<Graph["call"]>[0], signal?: AbortSignal) => {
		const answer = await graph.call(call, signal);
		return { account: answer.account, body: succeeded(answer) };
	};

	/** A draft as it stands: what a person is shown, and its HTML. */
	const read = async (draft: string, account: string | undefined, signal?: AbortSignal) => {
		const got = await run(
			{ method: "GET", path: at(draft), query: { $select: DRAFT }, headers: WHOLE, account },
			signal,
		);
		const message = got.body;
		if (message.isDraft !== true) throw new Error("This mail is not a draft: it was sent or received already.");
		const listed = await run(
			{
				method: "GET",
				path: `${at(draft)}/attachments`,
				query: { $select: "id,name,size,lastModifiedDateTime", $top: String(ATTACHMENTS_MAX) },
				account: got.account,
			},
			signal,
		);
		if (listed.body["@odata.nextLink"] !== undefined) throw new Error("This draft has too many attachments to show.");
		const attachments = records(listed.body.value);
		const html = words(record(message.body).content);
		const { text, plain, quote } = readBody(html);
		const to = addresses(message.toRecipients);
		const cc = addresses(message.ccRecipients);
		const bcc = addresses(message.bccRecipients);
		if (text.length > TEXT_CHARS_MAX) {
			throw new Error(`This mail is too long to show a person whole (${text.length} characters).`);
		}
		if (to.length + cc.length + bcc.length > RECIPIENTS_MAX) {
			throw new Error(`This mail has more than ${RECIPIENTS_MAX} recipients.`);
		}
		const from = addressOf(message.from) || got.account;
		const replyTo = addresses(message.replyTo);
		const subject = words(message.subject);
		const seen = [from, replyTo, to, cc, bcc, subject, html, attachments];
		const preview: SendPreview = {
			draft,
			account: got.account,
			digest: createHash("sha256").update(JSON.stringify(seen)).digest("hex"),
			from,
			replyTo,
			to,
			cc,
			bcc,
			subject,
			text,
			plain,
			quote: quote.slice(0, QUOTE_CHARS_MAX),
			quoteCut: quote.length > QUOTE_CHARS_MAX,
			attachments: attachments.map(({ name, size }) => ({ name: words(name), size: Number(size) || 0 })),
			link: httpsLink(message.webLink),
		};
		return { preview, html };
	};

	return {
		async search(search: MailSearch, signal?: AbortSignal): Promise<FoundMail> {
			const { query, folder, unread, since, texts, links, top, next, account } = search;
			const from = since === undefined ? undefined : new Date(since);
			if (from !== undefined && Number.isNaN(from.getTime())) throw new Error(`\`since\` is not a date: ${since}`);
			const inside = folder === undefined ? "" : `/mailFolders/${encodeURIComponent(folder)}`;
			const fields = [FOUND, texts === true ? "uniqueBody" : "bodyPreview", ...(links === true ? ["webLink"] : [])];
			const { account: as, body } = await run(
				next !== undefined
					? { method: "GET", path: next, account }
					: {
							method: "GET",
							path: `/me${inside}/messages`,
							account,
							query: {
								$select: fields.join(","),
								$top: String(top ?? 15),
								// Graph takes no filter or order beside a search.
								...(query !== undefined ? { $search: searched(query, from) } : listed(unread === true, from)),
							},
						},
				signal,
			);
			// A search can't tell read from unread, and knows days alone.
			const rows = records(body.value).filter(
				(row) =>
					(unread !== true || row.isRead === false) &&
					(from === undefined || new Date(words(row.receivedDateTime)) >= from),
			);
			const room = Math.min(TEXT_CHARS.max, Math.max(TEXT_CHARS.min, Math.floor(TEXTS_CHARS / (rows.length || 1))));
			return {
				account: as,
				rows: rows.map((row) => ({
					id: words(row.id),
					subject: words(row.subject),
					from: named(row.from),
					to: records(row.toRecipients).map(named),
					receivedAt: words(row.receivedDateTime),
					unread: row.isRead === false,
					draft: row.isDraft === true,
					hasAttachments: row.hasAttachments === true,
					...said(row, room),
					...(row.webLink === undefined ? {} : { link: httpsLink(row.webLink) }),
				})),
				next: words(body["@odata.nextLink"]),
			};
		},

		async thread({ message, account }: { message: string; account?: string | undefined }, signal?: AbortSignal) {
			const first = await run(
				{ method: "GET", path: at(message), query: { $select: "conversationId" }, account },
				signal,
			);
			const conversation = words(first.body.conversationId).replaceAll("'", "''");
			const { body } = await run(
				{
					method: "GET",
					path: "/me/messages",
					// Graph refuses an order beside this filter: sorted here.
					query: {
						$filter: `conversationId eq '${conversation}'`,
						$select:
							"id,subject,from,toRecipients,ccRecipients,receivedDateTime,isDraft,hasAttachments,uniqueBody,webLink",
						$top: String(THREAD_MAX),
					},
					account: first.account,
				},
				signal,
			);
			const messages = records(body.value).map((row) => {
				const text = htmlToText(words(record(row.uniqueBody).content));
				return {
					id: words(row.id),
					subject: words(row.subject),
					from: named(row.from),
					to: records(row.toRecipients).map(named),
					cc: records(row.ccRecipients).map(named),
					receivedAt: words(row.receivedDateTime),
					draft: row.isDraft === true,
					hasAttachments: row.hasAttachments === true,
					text: text.slice(0, TEXT_CHARS_MAX),
					cut: text.length > TEXT_CHARS_MAX,
					link: httpsLink(row.webLink),
				};
			});
			messages.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
			const answer: Thread = {
				account: first.account,
				messages,
				more: body["@odata.nextLink"] !== undefined,
			};
			return answer;
		},

		async draft({ to, cc, bcc, subject, text, account }: NewDraft, signal?: AbortSignal): Promise<DraftMade> {
			const made = await run(
				{
					method: "POST",
					path: "/me/messages",
					body: {
						subject,
						toRecipients: recipients(to),
						ccRecipients: recipients(cc ?? []),
						bccRecipients: recipients(bcc ?? []),
						body: { contentType: "HTML", content: textToHtml(text) },
					},
					account,
				},
				signal,
			);
			return { account: made.account, draft: words(made.body.id), link: httpsLink(made.body.webLink) };
		},

		async reply({ message, text, all, account }: ReplyDraft, signal?: AbortSignal): Promise<DraftMade> {
			const made = await run(
				{
					method: "POST",
					path: `${at(message)}/${all === true ? "createReplyAll" : "createReply"}`,
					account,
				},
				signal,
			);
			const draft = words(made.body.id);
			const as = made.account;
			try {
				const { body } = await run(
					{ method: "GET", path: at(draft), query: { $select: "body" }, headers: WHOLE, account: as },
					signal,
				);
				const content = withText(words(record(body.body).content), text);
				await run(
					{ method: "PATCH", path: at(draft), body: { body: { contentType: "HTML", content } }, account: as },
					signal,
				);
			} catch (error) {
				// No empty reply is left in Drafts.
				await graph.call({ method: "DELETE", path: at(draft), account: as }).catch(() => undefined);
				throw error;
			}
			return { account: as, draft, link: httpsLink(made.body.webLink) };
		},

		preview: async (draft: string, account: string | undefined, signal?: AbortSignal) =>
			(await read(draft, account, signal)).preview,

		/** Sends the draft a person approved, as they left it; refused when the draft is no longer the one they saw. */
		async send(approved: SendAnswer): Promise<Sent> {
			const { draft, account, to, cc, bcc, subject, text } = approved;
			const { preview, html } = await read(draft, account);
			if (preview.digest !== approved.digest) {
				throw new Error("The draft changed after a person approved it. Nothing was sent: ask again.");
			}
			if (to.length + cc.length + bcc.length === 0) throw new Error("This mail has no recipient.");
			if (text !== preview.text && !preview.plain)
				throw new Error("This mail's text can only be edited in Outlook.");
			const edits = {
				...(same(to, preview.to) ? {} : { toRecipients: recipients(to) }),
				...(same(cc, preview.cc) ? {} : { ccRecipients: recipients(cc) }),
				...(same(bcc, preview.bcc) ? {} : { bccRecipients: recipients(bcc) }),
				...(subject === preview.subject ? {} : { subject }),
				...(text === preview.text ? {} : { body: { contentType: "HTML", content: withText(html, text) } }),
			};
			const edited = Object.keys(edits);
			if (edited.length > 0) await run({ method: "PATCH", path: at(draft), body: edits, account });
			const answer = await graph.call({ method: "POST", path: `${at(draft)}/send`, account }).catch(() => {
				throw new Error(
					"Microsoft didn't answer. The mail may have been sent: check Sent Items before trying again.",
				);
			});
			succeeded(answer);
			return { account, to, cc, bcc, subject, text, edited: edited.length > 0 };
		},
	};
}

/** Outlook's search for `query`, from the day of `from` on. */
function searched(query: string, from: Date | undefined): string {
	const all = from === undefined ? query : `${query} received>=${from.toISOString().slice(0, 10)}`;
	return `"${all.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** The newest first, which Graph sorts beside a filter only when it is on the same field first. */
function listed(unread: boolean, from: Date | undefined): Record<string, string> {
	const $orderby = "receivedDateTime desc";
	if (!unread && from === undefined) return { $orderby };
	const after = `receivedDateTime ge ${from?.toISOString() ?? "1900-01-01T00:00:00Z"}`;
	return { $orderby, $filter: unread ? `${after} and isRead eq false` : after };
}

/** What a found mail says: its text where the search asked for it, else its preview. */
function said(row: Record<string, unknown>, room: number) {
	if (row.uniqueBody === undefined) return { preview: words(row.bodyPreview) };
	const text = mailText(words(record(row.uniqueBody).content));
	return { text: text.slice(0, room), ...(text.length > room ? { cut: true } : {}) };
}

function at(message: string): string {
	return `/me/messages/${encodeURIComponent(message)}`;
}

function recipients(emails: readonly string[]) {
	return emails.map((address) => ({ emailAddress: { address } }));
}

function addressOf(recipient: unknown): string {
	return words(record(record(recipient).emailAddress).address);
}

function addresses(list: unknown): string[] {
	return records(list).map(addressOf);
}

/** `Ann <ann@example.com>`. */
function named(recipient: unknown): string {
	const name = words(record(record(recipient).emailAddress).name);
	const address = addressOf(recipient);
	return name === "" || name === address ? address : `${name} <${address}>`;
}

function same(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((one, index) => one === b[index]);
}
