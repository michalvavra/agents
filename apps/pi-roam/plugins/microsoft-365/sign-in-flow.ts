// Signing in at Microsoft (OAuth 2.0 authorization code with PKCE) and refreshing a sign-in. The browser comes back to
// a listener on this machine, at the redirect address registered for the app. That listener holds a port, so whoever
// makes a flow closes it (`connection-registry.ts`).

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type RequestListener, type Server } from "node:http";
import type { ConfiguredAccount } from "./account-config.ts";
import type { MicrosoftSignIn, SignInStore } from "./sign-in-store.ts";
import { type FetchFunction, microsoftOAuthUrl, requestMicrosoftTokens, TokenRefusal } from "./token-request.ts";

const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const REFRESH_BEFORE_MS = 2 * 60_000;

/** A connection's sign-ins at Microsoft. */
export type SignInFlow = {
	/** `email`'s access token, refreshed when it is about to run out, or always with `renew`. */
	accessToken(email: string, renew?: boolean): Promise<string>;
	/** Starts `account`'s sign-in, ending one still waiting; answers the page at Microsoft to open. */
	startSignIn(account: ConfiguredAccount): Promise<string>;
	/** Ends a sign-in still waiting and starts none any more; tokens are still given, for calls that are ending. */
	close(): Promise<void>;
};

/** Signs accounts in and keeps them in `store`; `fetch` is a test's own. */
export function createSignInFlow(store: SignInStore, fetch: FetchFunction = globalThis.fetch): SignInFlow {
	/** The listener waiting for a browser: one at a time, since they share the address. */
	let waiting: Server | undefined;
	/** Aborted once the flow closed: no listener opens, and a code being exchanged signs nobody in. */
	const closing = new AbortController();
	/** One refresh per account at a time: calls side by side share it. */
	const refreshing = new Map<string, Promise<MicrosoftSignIn>>();

	/** Makes `next` the one listener waiting, and frees the port of the one before. */
	const replaceWaiting = async (next: Server | undefined) => {
		const before = waiting;
		waiting = next;
		await closeListener(before);
	};

	const refresh = async (signIn: MicrosoftSignIn): Promise<MicrosoftSignIn> => {
		const { email, clientId, tenant, scopes, refreshToken } = signIn;
		const ended = async () => {
			// Settings offers Sign in again.
			await store.remove(email);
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
		if (!(await store.renew(next))) throw signedOutError(email);
		return next;
	};

	/** Keeps the sign-in that `code`, brought back by the browser, stands for. */
	const finishSignIn = async (account: ConfiguredAccount, code: string, verifier: string) => {
		const { email, clientId, tenant, redirectUri, scopes } = account;
		const tokens = await requestMicrosoftTokens(
			fetch,
			tenant,
			{
				grant_type: "authorization_code",
				client_id: clientId,
				code,
				redirect_uri: redirectUri,
				code_verifier: verifier,
				scope: scopes.join(" "),
			},
			closing.signal,
		);
		closing.signal.throwIfAborted();
		await store.keep({ ...tokens, email, clientId, tenant, scopes });
	};

	return {
		async accessToken(email, renew = false) {
			const signIn = await store.read(email);
			if (signIn === undefined) throw signedOutError(email);
			if (!renew && signIn.expiresAt - Date.now() > REFRESH_BEFORE_MS) return signIn.accessToken;
			const running = refreshing.get(email) ?? refresh(signIn).finally(() => refreshing.delete(email));
			refreshing.set(email, running);
			return (await running).accessToken;
		},

		async startSignIn(account) {
			const redirect = localRedirect(account.redirectUri);
			await replaceWaiting(undefined);
			const verifier = randomBytes(32).toString("base64url");
			const state = randomBytes(16).toString("base64url");
			const server: Server = createServer(
				browserReturn(redirect, state, (code) => {
					// Its one answer is here: nothing else is taken.
					server.close();
					return code === null ? undefined : finishSignIn(account, code, verifier);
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
			await replaceWaiting(server);
			return authorizePage(account, state, verifier);
		},

		async close() {
			closing.abort();
			await replaceWaiting(undefined);
		},
	};
}

/**
 * Answers the browser Microsoft sends back to `redirect`, taking only the sign-in started with `state`: `take` gets its
 * code (`null`: Microsoft gave none) and answers the sign-in finishing (`undefined`: there is none).
 */
function browserReturn(
	redirect: URL,
	state: string,
	take: (code: string | null) => Promise<void> | undefined,
): RequestListener {
	return (request, response) => {
		const url = new URL(request.url ?? "/", redirect);
		const say = (status: number, words: string) => {
			response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
			response.end(words);
		};
		if (url.pathname !== redirect.pathname) return say(404, "Not found");
		if (!isSameSecret(url.searchParams.get("state") ?? "", state)) {
			return say(400, "This sign-in is not the one waiting.");
		}
		const finishing = take(url.searchParams.get("code"));
		if (finishing === undefined) return say(400, "Microsoft didn't sign you in. Try again from Pi.");
		finishing.then(
			() => say(200, "Signed in. You can close this tab."),
			() => say(502, "Microsoft didn't finish the sign-in. Try again from Pi."),
		);
	};
}

/** The page at Microsoft where a person signs `account` in. */
function authorizePage(account: ConfiguredAccount, state: string, verifier: string): string {
	const url = microsoftOAuthUrl(account.tenant, "authorize");
	url.search = new URLSearchParams({
		client_id: account.clientId,
		response_type: "code",
		redirect_uri: account.redirectUri,
		response_mode: "query",
		scope: account.scopes.join(" "),
		state,
		code_challenge: createHash("sha256").update(verifier).digest("base64url"),
		code_challenge_method: "S256",
		login_hint: account.email,
	}).toString();
	return url.toString();
}

/** `redirectUri` as an address to listen at; throws unless it is a port of this machine. */
function localRedirect(redirectUri: string): URL {
	const redirect = new URL(redirectUri);
	const local = redirect.hostname === "localhost" || redirect.hostname === "127.0.0.1";
	if (redirect.protocol !== "http:" || !local || redirect.port === "") {
		throw new Error("redirect_uri must be http://localhost:<port>/<path>");
	}
	return redirect;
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
	return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
