// Calls to Microsoft Graph as a signed-in account. A token is only ever sent to Graph itself: any other address is
// refused, and a download's redirect elsewhere drops it (`fetch` does across origins).
import { type AccountList, normalizeEmail } from "./accounts.ts";
import type { EventRow, EventsAnswer, GraphAnswer, MailAnswer, MailRow } from "./contract.ts";
import { perAccount, untilTaken } from "./per-account.ts";
import type { Fetch, SignIns } from "./sign-in.ts";

const GRAPH = "https://graph.microsoft.com";
const CALL_TIMEOUT_MS = 60_000;
const BODY_BYTES_MAX = 10 * 1024 * 1024;
export const MAIL_PAGE_SIZE = 10;

export type GraphCall = {
	readonly method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
	readonly path: string;
	readonly query?: Readonly<Record<string, string>> | undefined;
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly body?: unknown;
	readonly account?: string | undefined;
};

/** `path` as a Graph address: under v1.0 unless it says `/beta/`, or a whole Graph address as Graph gave it. */
export function graphUrl(path: string, query: Readonly<Record<string, string>> = {}): URL {
	const said = path.trim();
	const under = said.startsWith("/") ? said : `/${said}`;
	const url = /^https?:\/\//i.test(said)
		? new URL(said)
		: new URL(`${GRAPH}${/^\/(v1\.0|beta)(\/|$|\?)/.test(under) ? "" : "/v1.0"}${under}`);
	if (url.origin !== GRAPH) throw new Error(`Only ${GRAPH} addresses are allowed (got ${url.origin})`);
	for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
	return url;
}

export function graph(accounts: AccountList, signIns: SignIns, fetch: Fetch = globalThis.fetch) {
	const inTurn = perAccount();

	/** The account a call runs as: the one named, else the only one signed in. */
	const accountOf = async (named: string | undefined): Promise<string> => {
		const signedIn = (await accounts.list()).accounts.filter((one) => one.signedIn).map(({ email }) => email);
		if (named !== undefined) {
			const email = normalizeEmail(named);
			if (signedIn.includes(email)) return email;
			throw new Error(`${email} is not signed in (signed in: ${signedIn.join(", ") || "none"})`);
		}
		const [only, ...others] = signedIn;
		if (only === undefined) throw new Error("No Microsoft 365 account is signed in. A person signs in, in Settings.");
		if (others.length > 0) throw new Error(`Several accounts are signed in: pass account (${signedIn.join(", ")})`);
		return only;
	};

	const call = async (
		{ method, path, query, headers, body, account }: GraphCall,
		signal?: AbortSignal,
	): Promise<GraphAnswer> => {
		const email = await accountOf(account);
		const url = graphUrl(path, query);
		const sent = new Headers(headers);
		const text = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
		if (text !== undefined && !sent.has("Content-Type")) {
			sent.set("Content-Type", typeof body === "string" ? "text/plain" : "application/json");
		}
		const send = async (renew: boolean) => {
			sent.set("Authorization", `Bearer ${await signIns.accessToken(email, renew)}`);
			const timeout = AbortSignal.timeout(CALL_TIMEOUT_MS);
			return fetch(url, {
				method,
				headers: sent,
				signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
				...(text === undefined ? {} : { body: text }),
			});
		};
		return inTurn(email, async () => {
			let response = await untilTaken(() => send(false), signal);
			if (response.status === 401) {
				// Ended early at Microsoft: renewed once. Graph did nothing with a 401, so a change isn't made twice.
				await response.body?.cancel();
				response = await untilTaken(() => send(true), signal);
			}
			return read(email, response);
		});
	};

	/** Reads for an app: Graph's list, or its words when it refuses. */
	const list = async (path: string, query: Record<string, string>, account: string | undefined, prefer?: string) => {
		const answer = await call({
			method: "GET",
			path,
			query,
			account,
			...(prefer === undefined ? {} : { headers: { Prefer: prefer } }),
		});
		const body = succeeded(answer);
		return { rows: records(body.value), more: typeof body["@odata.nextLink"] === "string" };
	};

	const signedOut = async () => !(await accounts.list()).accounts.some((one) => one.signedIn);

	return {
		call,
		async unreadMail(page: number, account?: string): Promise<MailAnswer> {
			if (await signedOut()) return { kind: "signIn" };
			const { rows, more } = await list(
				"/me/mailFolders/inbox/messages",
				{
					$filter: "isRead eq false",
					$orderby: "receivedDateTime desc",
					$select: "id,subject,from,bodyPreview,receivedDateTime,webLink",
					$top: String(MAIL_PAGE_SIZE),
					$skip: String(page * MAIL_PAGE_SIZE),
				},
				account,
			);
			return { kind: "mail", rows: rows.map(mailRow), more };
		},
		async events(from: string, to: string, account?: string): Promise<EventsAnswer> {
			if (await signedOut()) return { kind: "signIn" };
			const { rows } = await list(
				"/me/calendarView",
				{
					startDateTime: new Date(from).toISOString(),
					endDateTime: new Date(to).toISOString(),
					$orderby: "start/dateTime",
					$select: "id,subject,start,end,isAllDay,isCancelled,location,webLink,onlineMeeting",
					$top: "50",
				},
				account,
				'outlook.timezone="UTC"',
			);
			return { kind: "events", rows: rows.filter((row) => row.isCancelled !== true).map(eventRow) };
		},
	};
}

async function read(account: string, response: Response): Promise<GraphAnswer> {
	const bytes = Buffer.from(await response.arrayBuffer());
	if (bytes.length > BODY_BYTES_MAX) throw new Error("The answer is over 10 MB. Ask for less with $select or $top.");
	const base = { account, status: response.status, headers: Object.fromEntries(response.headers) };
	if (bytes.length === 0) return { ...base, bodyEncoding: "empty", body: null };
	const type = (response.headers.get("content-type") ?? "").toLowerCase();
	if (type.includes("json")) {
		try {
			return { ...base, bodyEncoding: "json", body: JSON.parse(bytes.toString("utf8")) };
		} catch {
			return { ...base, bodyEncoding: "text", body: bytes.toString("utf8") };
		}
	}
	return type.startsWith("text/") || type.includes("xml")
		? { ...base, bodyEncoding: "text", body: bytes.toString("utf8") }
		: { ...base, bodyEncoding: "base64", body: bytes.toString("base64") };
}

function mailRow(row: Record<string, unknown>): MailRow {
	const from = record(record(row.from).emailAddress);
	return {
		id: words(row.id),
		subject: words(row.subject),
		from: words(from.name) || words(from.address),
		preview: words(row.bodyPreview),
		receivedAt: words(row.receivedDateTime),
		link: httpsLink(row.webLink),
	};
}

function eventRow(row: Record<string, unknown>): EventRow {
	return {
		id: words(row.id),
		subject: words(row.subject),
		start: utc(record(row.start).dateTime),
		end: utc(record(row.end).dateTime),
		allDay: row.isAllDay === true,
		where: words(record(row.location).displayName),
		link: httpsLink(row.webLink),
		joinLink: httpsLink(record(row.onlineMeeting).joinUrl),
	};
}

/** A call's body once Graph did it; throws Microsoft's words when it refused. */
export function succeeded(answer: GraphAnswer): Record<string, unknown> {
	const body = record(answer.body);
	if (answer.status >= 200 && answer.status < 300) return body;
	throw new Error(`Microsoft answered ${answer.status}: ${words(record(body.error).message) || "no reason given"}`);
}

export function records(value: unknown): Record<string, unknown>[] {
	return Array.isArray(value) ? value.map(record) : [];
}

/** Graph's `2026-12-26T09:00:00.0000000`, asked for in UTC, as an instant. */
function utc(value: unknown): string {
	const said = words(value);
	return said === "" ? "" : `${said.slice(0, 19)}Z`;
}

/** An invitation is anyone's text: only an https address becomes a link. */
export function httpsLink(value: unknown): string {
	const link = words(value);
	return URL.canParse(link) && new URL(link).protocol === "https:" ? link : "";
}

export function words(value: unknown): string {
	return typeof value === "string" ? value : "";
}

export function record(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

export type Graph = ReturnType<typeof graph>;
