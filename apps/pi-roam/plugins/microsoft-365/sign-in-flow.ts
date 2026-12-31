// Signing in at Microsoft (OAuth 2.0 authorization code with PKCE) and refreshing a sign-in. The browser comes back to
// a listener on this machine, at the redirect URI registered for the account's app. That listener holds a port, so whoever
// makes a flow closes it (`connection-server.ts`). Microsoft is asked for tokens with the code a browser brought back,
// or with the refresh token kept; its refusal is told by its code alone.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type RequestListener, type Server } from "node:http";
import { reportError } from "@earendil-works/pi-roam/v1";
import type { AccountSetup } from "./account-store.ts";
import { REDIRECT_URI_DEFAULT, SIGN_IN_SCOPES } from "./own.ts";
import type { MicrosoftSignIn, SignInStore } from "./sign-in-store.ts";

const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const REFRESH_BEFORE_MS = 2 * 60_000;

/** `fetch`, or a test's stand-in. */
export type FetchFunction = typeof fetch;

/** A connection's sign-ins at Microsoft. */
export type SignInFlow = {
	/** `email`'s access token, refreshed when it is about to run out. */
	accessToken(email: string): Promise<string>;
	/** `email`'s access token, always refreshed first. */
	renewedToken(email: string): Promise<string>;
	/** Starts `account`'s sign-in, ending one still waiting; answers the page at Microsoft to open. */
	startSignIn(account: AccountSetup): Promise<string>;
	/** Ends `email`'s sign-in if it is the one waiting: its account went or was changed. */
	cancelSignIn(email: string): Promise<void>;
	/** Ends a sign-in still waiting and starts none any more; tokens are still given, for calls that are ending. */
	close(): Promise<void>;
};

/** Signs accounts in and keeps them in `store`; `fetch` is a test's own. */
export function createSignInFlow(store: SignInStore, fetch: FetchFunction = globalThis.fetch): SignInFlow {
	/** The listener waiting for a browser: one at a time, since accounts may share an address. */
	let waiting: { readonly email: string; readonly server: Server } | undefined;
	/** Aborted once the flow closed: no listener opens, and a code being exchanged signs nobody in. */
	const closing = new AbortController();
	/** One refresh per account at a time: calls side by side share it. */
	const refreshing = new Map<string, Promise<MicrosoftSignIn>>();

	/** Makes `next` the one listener waiting, and frees the port of the one before. */
	const replaceWaiting = async (next: typeof waiting) => {
		const before = waiting;
		waiting = next;
		await closeListener(before?.server);
	};

	const refresh = async (signIn: MicrosoftSignIn): Promise<MicrosoftSignIn> => {
		const { email, clientId, tenant, scopes, refreshToken } = signIn;
		const ended = async () => {
			// Settings offers Sign in again.
			await store.remove(email, signIn);
			return signedOutError(email);
		};
		if (refreshToken === "") throw await ended();
		const tokens = await requestMicrosoftTokens(fetch, tenant, {
			grant_type: "refresh_token",
			client_id: clientId,
			refresh_token: refreshToken,
			scope: scopes.join(" "),
		}).catch(async (error: unknown) => {
			throw error instanceof TokenRefusal && error.code === "invalid_grant" ? await ended() : error;
		});
		const next = { ...signIn, ...tokens, refreshToken: tokens.refreshToken || refreshToken };
		// Signed out while it was asked: it stays signed out.
		if (!(await store.renew(signIn, next))) throw signedOutError(email);
		return next;
	};

	const signInOf = async (email: string): Promise<MicrosoftSignIn> => {
		const signIn = await store.read(email);
		if (signIn === undefined) throw signedOutError(email);
		return signIn;
	};

	const renewedTokenOf = async (signIn: MicrosoftSignIn): Promise<string> => {
		const { email } = signIn;
		const running = refreshing.get(email) ?? refresh(signIn).finally(() => refreshing.delete(email));
		refreshing.set(email, running);
		return (await running).accessToken;
	};

	/** Keeps the sign-in that `code`, brought back by the browser, stands for. */
	const finishSignIn = async (account: AccountSetup, redirectUri: string, code: string, verifier: string) => {
		const { email, clientId, tenant } = account;
		const tokens = await requestMicrosoftTokens(
			fetch,
			tenant,
			{
				grant_type: "authorization_code",
				client_id: clientId,
				code,
				redirect_uri: redirectUri,
				code_verifier: verifier,
				scope: SIGN_IN_SCOPES.join(" "),
			},
			closing.signal,
		);
		closing.signal.throwIfAborted();
		await store.keep({ ...tokens, email, clientId, tenant, scopes: SIGN_IN_SCOPES });
	};

	return {
		async accessToken(email) {
			const signIn = await signInOf(email);
			return signIn.expiresAt - Date.now() > REFRESH_BEFORE_MS ? signIn.accessToken : renewedTokenOf(signIn);
		},

		renewedToken: async (email) => renewedTokenOf(await signInOf(email)),

		async startSignIn(account) {
			const redirectUri = account.redirectUri || REDIRECT_URI_DEFAULT;
			const redirect = new URL(redirectUri);
			await replaceWaiting(undefined);
			const verifier = randomBytes(32).toString("base64url");
			const state = randomBytes(16).toString("base64url");
			const server: Server = createServer(
				browserReturn(redirect, state, (code) => {
					// Its one answer is here: nothing else is taken.
					server.close();
					return code === null ? undefined : finishSignIn(account, redirectUri, code, verifier);
				}),
			);
			await openListener(server, redirect);
			if (closing.signal.aborted) {
				await closeListener(server);
				throw new Error("Pi is reloading Microsoft 365. Sign in again in a moment.");
			}
			const timer = setTimeout(() => server.close(), SIGN_IN_TIMEOUT_MS);
			timer.unref();
			server.once("close", () => clearTimeout(timer));
			await replaceWaiting({ email: account.email, server });
			return authorizePage(account, redirectUri, state, verifier);
		},

		async cancelSignIn(email) {
			if (waiting?.email === email) await replaceWaiting(undefined);
		},

		async close() {
			closing.abort();
			await replaceWaiting(undefined);
		},
	};
}

/** What Microsoft gave; `refreshToken` `""`: none. */
type MicrosoftTokens = {
	readonly accessToken: string;
	readonly refreshToken: string;
	readonly expiresAt: number;
};

const TOKEN_TIMEOUT_MS = 15_000;
/** How long a token lasts when Microsoft doesn't say. */
const TOKEN_SECONDS_DEFAULT = 3600;

/** Asks for tokens with `params`; throws a `TokenRefusal` when Microsoft gives none. */
async function requestMicrosoftTokens(
	fetch: FetchFunction,
	tenant: string,
	params: Record<string, string>,
	signal?: AbortSignal,
): Promise<MicrosoftTokens> {
	const timeout = AbortSignal.timeout(TOKEN_TIMEOUT_MS);
	const response = await fetch(microsoftOAuthUrl(tenant, "token"), {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams(params).toString(),
		signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
	});
	// Microsoft's answer, read field by field below: an answer that is no JSON has none of them.
	const answer = (await response.json().catch(() => ({}))) as Record<string, unknown>;
	if (!response.ok || typeof answer.access_token !== "string") {
		throw new TokenRefusal(typeof answer.error === "string" ? answer.error : `HTTP ${response.status}`);
	}
	const seconds = Number(answer.expires_in);
	return {
		accessToken: answer.access_token,
		refreshToken: typeof answer.refresh_token === "string" ? answer.refresh_token : "",
		expiresAt: Date.now() + (seconds > 0 ? seconds : TOKEN_SECONDS_DEFAULT) * 1000,
	};
}

/** Microsoft's refusal by its code: its description may repeat what was sent, so it goes nowhere. */
class TokenRefusal extends Error {
	readonly code: string;
	constructor(code: string) {
		super(`Microsoft refused the sign-in (${code})`);
		this.code = code;
	}
}

/** The page of `tenant` at Microsoft that `endpoint` names. */
function microsoftOAuthUrl(tenant: string, endpoint: "authorize" | "token"): URL {
	return new URL(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/${endpoint}`);
}

/**
 * Answers the browser Microsoft sends back to `redirect`, taking only the sign-in started with `state`, once: `take`
 * gets its code (`null`: Microsoft gave none) and answers the sign-in finishing (`undefined`: there is none). Anything on
 * this machine may ask here, and an error left to itself would end the whole server: none leaves this handler.
 */
function browserReturn(
	redirect: URL,
	state: string,
	take: (code: string | null) => Promise<void> | undefined,
): RequestListener {
	let isTaken = false;
	const answerReturn = async (address: string): Promise<readonly [status: number, words: string]> => {
		if (!URL.canParse(address, redirect)) return [400, "This address can't be read."];
		const url = new URL(address, redirect);
		if (url.pathname !== redirect.pathname) return [404, "Not found"];
		// Closing the listener leaves the sockets open already: a second return may still come in on one.
		if (isTaken || !isSameSecret(url.searchParams.get("state") ?? "", state)) {
			return [400, "This sign-in is not the one waiting."];
		}
		isTaken = true;
		const finishing = take(url.searchParams.get("code"));
		if (finishing === undefined) return [400, "Microsoft didn't sign you in. Try again from Pi."];
		return finishing.then(
			() => [200, "Signed in. You can close this tab."] as const,
			() => [502, "Microsoft didn't finish the sign-in. Try again from Pi."] as const,
		);
	};
	return (request, response) => {
		answerReturn(request.url ?? "/")
			.then(([status, words]) => {
				response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
				response.end(words);
			})
			.catch((error: unknown) => {
				// Its name alone: what it says may repeat the address, which has the code.
				const name = error instanceof Error ? error.name : typeof error;
				reportError("microsoft-365: the browser's return", new Error(`the listener failed (${name})`));
				response.destroy();
			});
	};
}

/** The page at Microsoft where a person signs `account` in. */
function authorizePage(account: AccountSetup, redirectUri: string, state: string, verifier: string): string {
	const url = microsoftOAuthUrl(account.tenant, "authorize");
	url.search = new URLSearchParams({
		client_id: account.clientId,
		response_type: "code",
		redirect_uri: redirectUri,
		response_mode: "query",
		scope: SIGN_IN_SCOPES.join(" "),
		state,
		code_challenge: createHash("sha256").update(verifier).digest("base64url"),
		code_challenge_method: "S256",
		login_hint: account.email,
	}).toString();
	return url.toString();
}

async function openListener(server: Server, { port, hostname }: URL): Promise<void> {
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(Number(port), hostname, resolve);
	}).catch((error: Error & { code?: string }) => {
		throw error.code === "EADDRINUSE" ? new Error(`Port ${port} is in use. Another sign-in may be running.`) : error;
	});
}

/** Frees `server`'s port; one that took its answer already is let finish. */
async function closeListener(server: Server | undefined): Promise<void> {
	if (server?.listening !== true) return;
	server.closeAllConnections();
	await new Promise((resolve) => server.close(resolve));
}

function signedOutError(email: string): Error {
	return new Error(`${email} is signed out of Microsoft 365. Sign in from its page in Global's Settings.`);
}

/** Compared in constant time: how long it takes tells nothing of the secret. */
function isSameSecret(a: string, b: string): boolean {
	// By bytes: two texts of the same length may have different ones, which `timingSafeEqual` throws at.
	const [given, secret] = [Buffer.from(a), Buffer.from(b)];
	return given.length === secret.length && timingSafeEqual(given, secret);
}
