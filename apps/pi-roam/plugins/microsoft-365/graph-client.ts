// Calls to Microsoft Graph as a signed-in account. A token is only ever sent to Graph itself: any other address is
// refused, and a download's redirect elsewhere drops it (`fetch` does across origins).
// Microsoft takes four calls at a time on a mailbox and refuses the rest with a 429. Calls wait their turn here, and one
// refused so is made again: Microsoft did nothing with it, so nothing is sent or changed twice.

import { setTimeout as sleep } from "node:timers/promises";
import type { AccountList } from "./connection-accounts.ts";
import type { GraphAnswer } from "./contract.ts";
import { normalizeEmailAddress } from "./email-address.ts";
import { graphRecord, graphText } from "./graph-json.ts";
import type { FetchFunction, SignInFlow } from "./sign-in-flow.ts";

const GRAPH_ORIGIN = "https://graph.microsoft.com";
const CALL_TIMEOUT_MS = 60_000;
const BODY_BYTES_MAX = 10 * 1024 * 1024;

/** One call: `path` as `graphUrl` takes it, `account` left out for the only one signed in. */
export type GraphCall = {
	readonly method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
	readonly path: string;
	readonly query?: Readonly<Record<string, string>> | undefined;
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly body?: unknown;
	readonly account?: string | undefined;
};

/** Graph for one connection. */
export type GraphClient = {
	/** Graph's answer, a refusal too; `signal` stops it. */
	call(call: GraphCall, signal?: AbortSignal): Promise<GraphAnswer>;
};

/** `path` as a Graph address: under v1.0 unless it says `/beta/`, or a whole Graph address as Graph gave it. */
export function graphUrl(path: string, query: Readonly<Record<string, string>> = {}): URL {
	const said = path.trim();
	const under = said.startsWith("/") ? said : `/${said}`;
	const url = /^https?:\/\//i.test(said)
		? new URL(said)
		: new URL(`${GRAPH_ORIGIN}${/^\/(v1\.0|beta)(\/|$|\?)/.test(under) ? "" : "/v1.0"}${under}`);
	if (url.origin !== GRAPH_ORIGIN) {
		throw new Error(`Only ${GRAPH_ORIGIN} addresses are allowed (got ${url.origin})`);
	}
	for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
	return url;
}

/** Graph as the accounts of `accounts`, with the tokens of `signIns`; `fetch` is a test's own. */
export function createGraphClient(
	accounts: AccountList,
	signIns: Pick<SignInFlow, "accessToken" | "renewedToken">,
	fetch: FetchFunction = globalThis.fetch,
): GraphClient {
	const inTurn = createAccountQueue();

	/** The account a call runs as: the one named, else the only one signed in. */
	const accountOf = async (named: string | undefined): Promise<string> => {
		const listed = (await accounts.listAccounts()).accounts;
		const signedIn = listed.filter((one) => one.signedIn).map(({ email }) => email);
		if (named !== undefined) {
			const email = normalizeEmailAddress(named);
			if (signedIn.includes(email)) return email;
			throw new Error(`${email} is not signed in (signed in: ${signedIn.join(", ") || "none"})`);
		}
		const [only, ...others] = signedIn;
		if (only === undefined) throw new Error("No Microsoft 365 account is signed in. A person signs in, in Settings.");
		if (others.length > 0) throw new Error(`Several accounts are signed in: pass account (${signedIn.join(", ")})`);
		return only;
	};

	return {
		async call({ method, path, query, headers, body, account }, signal) {
			const email = await accountOf(account);
			const url = graphUrl(path, query);
			const sent = new Headers(headers);
			const text = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
			if (text !== undefined && !sent.has("Content-Type")) {
				sent.set("Content-Type", typeof body === "string" ? "text/plain" : "application/json");
			}
			const send = async (tokenOf: (email: string) => Promise<string>) => {
				// Set last: a caller's own Authorization never stands.
				sent.set("Authorization", `Bearer ${await tokenOf(email)}`);
				const timeout = AbortSignal.timeout(CALL_TIMEOUT_MS);
				return fetch(url, {
					method,
					headers: sent,
					signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
					...(text === undefined ? {} : { body: text }),
				});
			};
			return inTurn(email, async () => {
				let response = await retryWhileThrottled(() => send(signIns.accessToken), signal);
				if (response.status === 401) {
					// Ended early at Microsoft: renewed once. Graph did nothing with a 401, so a change isn't made twice.
					await response.body?.cancel();
					response = await retryWhileThrottled(() => send(signIns.renewedToken), signal);
				}
				return graphAnswerOf(email, response);
			});
		},
	};
}

/** A call's body once Graph did it; throws Microsoft's words when it refused. */
export function acceptedGraphBody(answer: GraphAnswer): Record<string, unknown> {
	const body = graphRecord(answer.body);
	if (answer.status >= 200 && answer.status < 300) return body;
	const why = graphText(graphRecord(body.error).message) || "no reason given";
	throw new Error(`Microsoft answered ${answer.status}: ${why}`);
}

/** Makes `call` and answers its body, and the account it ran as; throws Microsoft's words when it refused. */
export async function runGraphCall(graph: GraphClient, call: GraphCall, signal?: AbortSignal) {
	const answer = await graph.call(call, signal);
	return { account: answer.account, body: acceptedGraphBody(answer) };
}

/** The path of the mail with id `message`. */
export function graphMessagePath(message: string): string {
	return `/me/messages/${encodeURIComponent(message)}`;
}

const CALLS_AT_ONCE = 3;

/** Runs work for an account once it has a place, in the order asked. */
export type AccountQueue = <T>(account: string, work: () => Promise<T>) => Promise<T>;

/** A queue of its own, with at most `CALLS_AT_ONCE` side by side for each account. */
export function createAccountQueue(): AccountQueue {
	const running = new Map<string, number>();
	const waiting = new Map<string, (() => void)[]>();
	return async (account, work) => {
		const now = running.get(account) ?? 0;
		if (now < CALLS_AT_ONCE) running.set(account, now + 1);
		// The one that ends hands its place over.
		else await new Promise<void>((go) => waiting.set(account, [...(waiting.get(account) ?? []), go]));
		try {
			return await work();
		} finally {
			const [next, ...rest] = waiting.get(account) ?? [];
			if (next === undefined) running.set(account, (running.get(account) ?? 1) - 1);
			else {
				waiting.set(account, rest);
				next();
			}
		}
	};
}

const TRIES_MAX = 4;
const PAUSE_MS_MAX = 30_000;

/** `send`'s answer, asked again after the pause Microsoft names while it says there are too many calls. */
export async function retryWhileThrottled(send: () => Promise<Response>, signal?: AbortSignal): Promise<Response> {
	for (let tried = 1; ; tried++) {
		const response = await send();
		if (response.status !== 429 || tried === TRIES_MAX) return response;
		await response.body?.cancel();
		const named = Number(response.headers.get("retry-after"));
		const pause = named > 0 ? named * 1000 : 250 * 2 ** tried;
		await sleep(Math.min(pause, PAUSE_MS_MAX), undefined, signal === undefined ? {} : { signal });
	}
}

async function graphAnswerOf(account: string, response: Response): Promise<GraphAnswer> {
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
