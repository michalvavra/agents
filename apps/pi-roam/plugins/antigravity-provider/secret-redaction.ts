// Takes secrets out of what agy prints before it reaches an error message, a log or Pi Roam's state.

const SECRET_PATTERNS: readonly (readonly [RegExp, string])[] = [
	[/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gu, "<redacted-key>"],
	[/\b(?:AIza|sk-|npm_|gh[opurs]_)[A-Za-z0-9_-]{8,}/gu, "<redacted>"],
	// Google's access and refresh tokens, authorization codes and client secrets.
	[/\b(?:ya29\.|1\/\/)[A-Za-z0-9._~+/-]{12,}/gu, "<redacted>"],
	[/\b4\/0A[A-Za-z0-9_-]{10,}/gu, "<redacted>"],
	[/\bGOCSPX-[A-Za-z0-9_-]{10,}/gu, "<redacted>"],
	// A JWT.
	[/\beyJ[A-Za-z0-9_-]{8,256}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/gu, "<redacted>"],
	[/\b(https?:\/\/)[^/?#\s]*@/giu, "$1<redacted>@"],
	[/((?:authorization|cookie|set-cookie)\s*[:=]\s*)[^\r\n]+/giu, "$1<redacted>"],
	[/\b(Bearer\s+)(?=[A-Za-z0-9._~+/-]*\d|[A-Za-z0-9._~+/-]{24})[A-Za-z0-9._~+/-]{8,}/giu, "$1<redacted>"],
	[
		/((?:["']?(?:access_token|refresh_token|id_token|client_secret|api[-_]?key|passw(?:or)?d|authorization)["']?)\s*[:=]\s*["']?)[^"'\s,;&}]+/giu,
		"$1<redacted>",
	],
];

/** `text` with the secrets it is known to hold replaced. Best effort: a secret of an unknown form passes. */
export function redactSecrets(text: string): string {
	return SECRET_PATTERNS.reduce((redacted, [pattern, replacement]) => redacted.replace(pattern, replacement), text);
}

/** The message of whatever was thrown, redacted. */
export function redactedErrorText(error: unknown): string {
	return redactSecrets(error instanceof Error ? error.message : String(error));
}
