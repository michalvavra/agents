// Finding and reading mail for agents: a search, with what each mail says where asked for, and a whole conversation.

import type { FoundMail, MailSearch, Thread } from "./contract.ts";
import { type GraphClient, graphMessagePath, runGraphCall } from "./graph-client.ts";
import { graphRecord, graphRecords, graphText, httpsLink, recipientLabel } from "./graph-json.ts";
import { htmlToText, receivedMailText } from "./mail-text.ts";
import { MAIL_TEXT_CHARS_MAX } from "./own.ts";

const FOUND_FIELDS = "id,subject,from,toRecipients,receivedDateTime,isRead,isDraft,hasAttachments";
const THREAD_FIELDS =
	"id,subject,from,toRecipients,ccRecipients,receivedDateTime,isDraft,hasAttachments,uniqueBody,webLink";
const SEARCH_ROWS_DEFAULT = 15;
const THREAD_MAILS_MAX = 50;
/** The texts of one search together, shared evenly, within what one mail may take. */
const SEARCH_TEXT_CHARS = 24_000;
const ROW_TEXT_CHARS = { min: 1_500, max: 8_000 };

/** Mail search and reading through `graph`. */
export function createMailSearch(graph: GraphClient) {
	return {
		/** One page of the mail `search` describes, the newest first. */
		async searchMail(search: MailSearch, signal?: AbortSignal): Promise<FoundMail> {
			const { query, folder, unread, since, texts, links, top, next, account: named } = search;
			const from = since === undefined ? undefined : new Date(since);
			if (from !== undefined && Number.isNaN(from.getTime())) throw new Error(`\`since\` is not a date: ${since}`);
			const inside = folder === undefined ? "" : `/mailFolders/${encodeURIComponent(folder)}`;
			const says = texts === true ? "uniqueBody" : "bodyPreview";
			const { account, body } = await runGraphCall(
				graph,
				next !== undefined
					? { method: "GET", path: next, account: named }
					: {
							method: "GET",
							path: `/me${inside}/messages`,
							account: named,
							query: {
								$select: [FOUND_FIELDS, says, ...(links === true ? ["webLink"] : [])].join(","),
								$top: String(top ?? SEARCH_ROWS_DEFAULT),
								// Graph takes no filter or order beside a search.
								...(query !== undefined
									? { $search: outlookSearch(query, from) }
									: newestFirst(unread === true, from)),
							},
						},
				signal,
			);
			// A search can't tell read from unread, and knows days alone.
			const rows = graphRecords(body.value).filter(
				(row) =>
					(unread !== true || row.isRead === false) &&
					(from === undefined || new Date(graphText(row.receivedDateTime)) >= from),
			);
			const share = Math.floor(SEARCH_TEXT_CHARS / (rows.length || 1));
			const room = Math.min(ROW_TEXT_CHARS.max, Math.max(ROW_TEXT_CHARS.min, share));
			return {
				account,
				rows: rows.map((row) => ({
					id: graphText(row.id),
					subject: graphText(row.subject),
					from: recipientLabel(row.from),
					to: graphRecords(row.toRecipients).map(recipientLabel),
					receivedAt: graphText(row.receivedDateTime),
					unread: row.isRead === false,
					draft: row.isDraft === true,
					hasAttachments: row.hasAttachments === true,
					...foundMailWords(row, room),
					...(row.webLink === undefined ? {} : { link: httpsLink(row.webLink) }),
				})),
				next: graphText(body["@odata.nextLink"]),
			};
		},

		/** The conversation the mail `message` is in, oldest first. */
		async readThread(
			{ message, account: named }: { readonly message: string; readonly account?: string | undefined },
			signal?: AbortSignal,
		): Promise<Thread> {
			const first = await runGraphCall(
				graph,
				{ method: "GET", path: graphMessagePath(message), query: { $select: "conversationId" }, account: named },
				signal,
			);
			const { account } = first;
			const conversation = graphText(first.body.conversationId).replaceAll("'", "''");
			const { body } = await runGraphCall(
				graph,
				{
					method: "GET",
					path: "/me/messages",
					// Graph refuses an order beside this filter: sorted here.
					query: {
						$filter: `conversationId eq '${conversation}'`,
						$select: THREAD_FIELDS,
						$top: String(THREAD_MAILS_MAX),
					},
					account,
				},
				signal,
			);
			const messages = graphRecords(body.value)
				.map(threadMailOf)
				.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
			return { account, messages, more: body["@odata.nextLink"] !== undefined };
		},
	};
}

/** Outlook's search for `query`, from the day of `from` on. */
function outlookSearch(query: string, from: Date | undefined): string {
	const all = from === undefined ? query : `${query} received>=${from.toISOString().slice(0, 10)}`;
	return `"${all.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** The newest first, which Graph sorts beside a filter only when it is on the same field first. */
function newestFirst(unread: boolean, from: Date | undefined): Record<string, string> {
	const $orderby = "receivedDateTime desc";
	if (!unread && from === undefined) return { $orderby };
	const after = `receivedDateTime ge ${from?.toISOString() ?? "1900-01-01T00:00:00Z"}`;
	return { $orderby, $filter: unread ? `${after} and isRead eq false` : after };
}

/** What a found mail says: its text where the search asked for it, at most `room` characters, else its preview. */
function foundMailWords(row: Record<string, unknown>, room: number) {
	if (row.uniqueBody === undefined) return { preview: graphText(row.bodyPreview) };
	const text = receivedMailText(graphText(graphRecord(row.uniqueBody).content));
	return { text: text.slice(0, room), ...(text.length > room ? { cut: true } : {}) };
}

function threadMailOf(row: Record<string, unknown>): Thread["messages"][number] {
	const text = htmlToText(graphText(graphRecord(row.uniqueBody).content));
	return {
		id: graphText(row.id),
		subject: graphText(row.subject),
		from: recipientLabel(row.from),
		to: graphRecords(row.toRecipients).map(recipientLabel),
		cc: graphRecords(row.ccRecipients).map(recipientLabel),
		receivedAt: graphText(row.receivedDateTime),
		draft: row.isDraft === true,
		hasAttachments: row.hasAttachments === true,
		text: text.slice(0, MAIL_TEXT_CHARS_MAX),
		cut: text.length > MAIL_TEXT_CHARS_MAX,
		link: httpsLink(row.webLink),
	};
}
