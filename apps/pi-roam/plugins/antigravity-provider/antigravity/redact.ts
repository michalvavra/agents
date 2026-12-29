const SECRET_PATTERNS: Array<[RegExp, string]> = [
	[/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gu, "<redacted-key>"],
	[/\b(?:AIza|sk-|npm_|gh[opurs]_)[A-Za-z0-9_-]{8,}/gu, "<redacted>"],
	[/\b(?:ya29\.|1\/\/)[A-Za-z0-9._~+/-]{12,}/gu, "<redacted>"],
	[/\b4\/0A[A-Za-z0-9_-]{10,}/gu, "<redacted>"],
	[/\bGOCSPX-[A-Za-z0-9_-]{10,}/gu, "<redacted>"],
	[/\beyJ[A-Za-z0-9_-]{8,256}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/gu, "<redacted>"],
	[/\b(https?:\/\/)[^/?#\s]*@/giu, "$1<redacted>@"],
	[/((?:authorization|cookie|set-cookie)\s*[:=]\s*)[^\r\n]+/giu, "$1<redacted>"],
	[/\b(Bearer\s+)(?=[A-Za-z0-9._~+/-]*\d|[A-Za-z0-9._~+/-]{24})[A-Za-z0-9._~+/-]{8,}/giu, "$1<redacted>"],
	[
		/((?:["']?(?:access_token|refresh_token|id_token|client_secret|api[-_]?key|passw(?:or)?d|authorization)["']?)\s*[:=]\s*["']?)[^"'\s,;&}]+/giu,
		"$1<redacted>",
	],
];

/** Best-effort secret redaction for error messages and stderr tails. */
export function redactText(text: string): string {
	let out = text;
	for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
	return out;
}
