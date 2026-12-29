// Asking Microsoft for an account's tokens: with the code a browser brought back, or with the refresh token kept. Its
// refusal is told by its code alone.

const TOKEN_TIMEOUT_MS = 15_000;
/** How long a token lasts when Microsoft doesn't say. */
const TOKEN_SECONDS_DEFAULT = 3600;

/** `fetch`, or a test's stand-in. */
export type FetchFunction = typeof fetch;

/** What Microsoft gave; `refreshToken` `""`: none. */
export type MicrosoftTokens = {
	readonly accessToken: string;
	readonly refreshToken: string;
	readonly expiresAt: number;
};

/** Microsoft's refusal by its code: its description may repeat what was sent, so it goes nowhere. */
export class TokenRefusal extends Error {
	readonly code: string;
	constructor(code: string) {
		super(`Microsoft refused the sign-in (${code})`);
		this.code = code;
	}
}

/** The page of `tenant` at Microsoft that `endpoint` names. */
export function microsoftOAuthUrl(tenant: string, endpoint: "authorize" | "token"): URL {
	return new URL(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/${endpoint}`);
}

/** Asks for tokens with `params`; throws a `TokenRefusal` when Microsoft gives none. */
export async function requestMicrosoftTokens(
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
