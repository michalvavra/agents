// Signing in at Microsoft (OAuth 2.0 authorization code with PKCE) and refreshing a sign-in. The browser comes back to
// a listener on this machine, at the redirect address registered for the app.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { OAuthConfig } from "./accounts.ts";
import type { SignIn, SignInStore } from "./sign-in-store.ts";

const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const TOKEN_TIMEOUT_MS = 15_000;
const REFRESH_BEFORE_MS = 2 * 60_000;

export type Fetch = typeof fetch;

/** Signs accounts in and keeps them in `store`; `fetch` is a test's own. */
export function signIns(store: SignInStore, fetch: Fetch = globalThis.fetch) {
	/** The listener waiting for a browser: one at a time, since they share the address. */
	let waiting: Server | undefined;
	/** One refresh per account at a time: calls side by side share it. */
	const refreshing = new Map<string, Promise<SignIn>>();

	const requestToken = async (tenant: string, params: Record<string, string>) => {
		const response = await fetch(
			`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
			{
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams(params).toString(),
				signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
			},
		);
		const answer = (await response.json().catch(() => ({}))) as Record<string, unknown>;
		if (!response.ok || typeof answer.access_token !== "string") {
			const code = typeof answer.error === "string" ? answer.error : `HTTP ${response.status}`;
			throw new SignInError(code);
		}
		const seconds = Number(answer.expires_in);
		return {
			accessToken: answer.access_token,
			refreshToken: typeof answer.refresh_token === "string" ? answer.refresh_token : "",
			expiresAt: Date.now() + (seconds > 0 ? seconds : 3600) * 1000,
		};
	};

	const refresh = async (signIn: SignIn): Promise<SignIn> => {
		const { email, clientId, tenant, scopes, refreshToken } = signIn;
		const ended = async () => {
			// Settings offers Sign in again.
			await store.remove(email);
			return signInAgain(email);
		};
		if (refreshToken === "") throw await ended();
		const answer = await requestToken(tenant, {
			grant_type: "refresh_token",
			client_id: clientId,
			refresh_token: refreshToken,
			scope: scopes.join(" "),
		}).catch(async (error: unknown) => {
			throw error instanceof SignInError && error.code === "invalid_grant" ? await ended() : error;
		});
		const next = { ...signIn, ...answer, refreshToken: answer.refreshToken || refreshToken };
		// Signed out while it was asked: it stays signed out.
		if (!(await store.renew(next))) throw signInAgain(email);
		return next;
	};

	return {
		/** `email`'s access token, refreshed when it is about to run out, or always with `renew`. */
		async accessToken(email: string, renew = false): Promise<string> {
			const signIn = await store.read(email);
			if (signIn === undefined) throw signInAgain(email);
			if (!renew && signIn.expiresAt - Date.now() > REFRESH_BEFORE_MS) return signIn.accessToken;
			const running = refreshing.get(email) ?? refresh(signIn).finally(() => refreshing.delete(email));
			refreshing.set(email, running);
			return (await running).accessToken;
		},

		/** Starts `account`'s sign-in, ending one still waiting; answers the page at Microsoft to open. */
		async start(account: OAuthConfig): Promise<string> {
			const redirect = new URL(account.redirectUri);
			const local = redirect.hostname === "localhost" || redirect.hostname === "127.0.0.1";
			if (redirect.protocol !== "http:" || !local || redirect.port === "") {
				throw new Error("redirect_uri must be http://localhost:<port>/<path>");
			}
			await closed(waiting);
			const verifier = randomBytes(32).toString("base64url");
			const state = randomBytes(16).toString("base64url");
			const server = createServer((request, response) => {
				const url = new URL(request.url ?? "/", redirect);
				const say = (status: number, words: string) => {
					response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
					response.end(words);
				};
				if (url.pathname !== redirect.pathname) return say(404, "Not found");
				if (!same(url.searchParams.get("state") ?? "", state))
					return say(400, "This sign-in is not the one waiting.");
				const code = url.searchParams.get("code");
				// Its one answer is here: nothing else is taken.
				server.close();
				if (code === null) return say(400, "Microsoft didn't sign you in. Try again from Pi.");
				requestToken(account.tenant, {
					grant_type: "authorization_code",
					client_id: account.clientId,
					code,
					redirect_uri: account.redirectUri,
					code_verifier: verifier,
					scope: account.scopes.join(" "),
				})
					.then((answer) =>
						store.keep({
							...answer,
							email: account.email,
							clientId: account.clientId,
							tenant: account.tenant,
							scopes: account.scopes,
						}),
					)
					.then(
						() => say(200, "Signed in. You can close this tab."),
						() => say(502, "Microsoft didn't finish the sign-in. Try again from Pi."),
					);
			});
			await new Promise<void>((resolve, reject) => {
				server.once("error", reject);
				server.listen(Number(redirect.port), redirect.hostname, resolve);
			}).catch((error: Error & { code?: string }) => {
				throw error.code === "EADDRINUSE"
					? new Error(`Port ${redirect.port} is in use. Another sign-in may be running.`)
					: error;
			});
			waiting = server;
			const timer = setTimeout(() => server.close(), SIGN_IN_TIMEOUT_MS);
			timer.unref();
			server.once("close", () => clearTimeout(timer));

			const url = new URL(
				`https://login.microsoftonline.com/${encodeURIComponent(account.tenant)}/oauth2/v2.0/authorize`,
			);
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
		},

		/** Ends a sign-in still waiting. */
		close: () => closed(waiting),
	};
}

export type SignIns = ReturnType<typeof signIns>;

/** Microsoft's refusal by its code: its description may repeat what was sent, so it goes nowhere. */
class SignInError extends Error {
	readonly code: string;
	constructor(code: string) {
		super(`Microsoft refused the sign-in (${code})`);
		this.code = code;
	}
}

function signInAgain(email: string): Error {
	return new Error(`${email} is signed out of Microsoft 365. Sign in from its page in Global's Settings.`);
}

function same(a: string, b: string): boolean {
	return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

async function closed(server: Server | undefined): Promise<void> {
	if (server?.listening !== true) return;
	server.closeAllConnections();
	await new Promise((resolve) => server.close(resolve));
}
