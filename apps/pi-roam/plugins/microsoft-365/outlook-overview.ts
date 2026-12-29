// The lists other plugins' pages show: unread mail and calendar events, or that nobody is signed in. Both are read as
// the caller asks and stop when the caller goes.

import type { AccountList } from "./connection-accounts.ts";
import type { EventRow, EventsAnswer, MailAnswer, MailRow } from "./contract.ts";
import { type GraphClient, runGraphCall } from "./graph-client.ts";
import { graphRecord, graphRecords, graphText, httpsLink } from "./graph-json.ts";

const MAIL_PAGE_SIZE = 10;
const EVENTS_MAX = 50;

/** The overview of the accounts of `accounts`, read through `graph`. */
export function createOutlookOverview(accounts: AccountList, graph: GraphClient) {
	const isSignedOut = async () => !(await accounts.listAccounts()).accounts.some((one) => one.signedIn);

	return {
		/** Page `page` (from 0) of the inbox's unread mail, the newest first. */
		async listUnreadMail(page: number, account?: string, signal?: AbortSignal): Promise<MailAnswer> {
			if (await isSignedOut()) return { kind: "signIn" };
			const { body } = await runGraphCall(
				graph,
				{
					method: "GET",
					path: "/me/mailFolders/inbox/messages",
					query: {
						$filter: "isRead eq false",
						$orderby: "receivedDateTime desc",
						$select: "id,subject,from,bodyPreview,receivedDateTime,webLink",
						$top: String(MAIL_PAGE_SIZE),
						$skip: String(page * MAIL_PAGE_SIZE),
					},
					account,
				},
				signal,
			);
			const more = typeof body["@odata.nextLink"] === "string";
			return { kind: "mail", rows: graphRecords(body.value).map(mailRowOf), more };
		},

		/** The events between `from` and `to` (ISO), in order, without the cancelled ones. */
		async listEvents(from: string, to: string, account?: string, signal?: AbortSignal): Promise<EventsAnswer> {
			if (await isSignedOut()) return { kind: "signIn" };
			const { body } = await runGraphCall(
				graph,
				{
					method: "GET",
					path: "/me/calendarView",
					query: {
						startDateTime: new Date(from).toISOString(),
						endDateTime: new Date(to).toISOString(),
						$orderby: "start/dateTime",
						$select: "id,subject,start,end,isAllDay,isCancelled,location,webLink,onlineMeeting",
						$top: String(EVENTS_MAX),
					},
					// `utcInstant` reads its times so.
					headers: { Prefer: 'outlook.timezone="UTC"' },
					account,
				},
				signal,
			);
			const going = graphRecords(body.value).filter((row) => row.isCancelled !== true);
			return { kind: "events", rows: going.map(eventRowOf) };
		},
	};
}

function mailRowOf(row: Record<string, unknown>): MailRow {
	const from = graphRecord(graphRecord(row.from).emailAddress);
	return {
		id: graphText(row.id),
		subject: graphText(row.subject),
		from: graphText(from.name) || graphText(from.address),
		preview: graphText(row.bodyPreview),
		receivedAt: graphText(row.receivedDateTime),
		link: httpsLink(row.webLink),
	};
}

function eventRowOf(row: Record<string, unknown>): EventRow {
	return {
		id: graphText(row.id),
		subject: graphText(row.subject),
		start: utcInstant(graphRecord(row.start).dateTime),
		end: utcInstant(graphRecord(row.end).dateTime),
		allDay: row.isAllDay === true,
		where: graphText(graphRecord(row.location).displayName),
		link: httpsLink(row.webLink),
		joinLink: httpsLink(graphRecord(row.onlineMeeting).joinUrl),
	};
}

/** Graph's `2026-12-26T09:00:00.0000000`, asked for in UTC, as an instant. */
function utcInstant(value: unknown): string {
	const said = graphText(value);
	return said === "" ? "" : `${said.slice(0, 19)}Z`;
}
