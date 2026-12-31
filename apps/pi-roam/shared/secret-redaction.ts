// Takes secrets out of what a provider's CLI or server says before it reaches an error message, a log or Pi Roam's
// state. Best effort: a secret of an unknown form passes. Text is cut to length only after it is redacted: half a token
// no longer looks like one.

/** How much of a long text is looked at, from the end that is kept. */
const WINDOW_CHARS = 65_536;

const REDACTED = "<redacted>";

/** Each form of secret, and what stands in its place; in this order. */
const SECRET_PATTERNS: readonly (readonly [RegExp, string])[] = [
	// A private key, also one whose end or start was cut off.
	[/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gu, "<redacted-key>"],
	[/^[\s\S]*-----END [A-Z ]*PRIVATE KEY-----/u, "<redacted-key>"],
	// Anthropic's keys and OAuth tokens, however short they were cut.
	[/\bsk-ant-[A-Za-z0-9_-]*/gu, REDACTED],
	[/\b(?:AIza|sk-|npm_|gh[opurs]_)[A-Za-z0-9_-]{8,}/gu, REDACTED],
	// Google's access and refresh tokens, authorization codes and client secrets.
	[/\b(?:ya29\.|1\/\/)[A-Za-z0-9._~+/-]{12,}/gu, REDACTED],
	[/\b4\/0A[A-Za-z0-9_-]{10,}/gu, REDACTED],
	[/\bGOCSPX-[A-Za-z0-9_-]{10,}/gu, REDACTED],
	// A JWT.
	[/\beyJ[A-Za-z0-9_-]{8,256}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/gu, REDACTED],
	// The Claude Code plugin's local relay: whoever knows the path may use the turn's one request.
	[/(\/turn\/)[A-Za-z0-9_-]{8,}/gu, `$1${REDACTED}`],
	[/\b(https?:\/\/)[^/?#\s]*@/giu, `$1${REDACTED}@`],
	// A header of one token: what follows it on the line stays, such as the word Pi decides on whether to ask again.
	[/(authorization\\*["']?\s*[:=]\s*\\*["']?)(?:Bearer|Basic|Token)\s+[^\s"',;\\]+/giu, `$1${REDACTED}`],
	[/(cookie\\*["']\s*:\s*\\*["'])[^"'\\]+/giu, `$1${REDACTED}`],
	// Any other: the whole line, unless it is redacted already.
	[/((?:authorization|cookie)\s*[:=])(?!\s*<redacted>)(\s*)[^\r\n]+/giu, `$1$2${REDACTED}`],
	[/\b(Bearer\s+)(?=[A-Za-z0-9._~+/-]*\d|[A-Za-z0-9._~+/-]{24})[A-Za-z0-9._~+/-]{8,}/giu, `$1${REDACTED}`],
	// Named values, as a header, an assignment or JSON, also JSON within a JSON text (\").
	[
		/((?:access_?token|refresh_?token|id_?token|client_?secret|api[-_]?key|x-pi-roam-token|passw(?:or)?d|authorization)\\*["']?\s*[:=]\s*\\*["']?)[^"'\s,;&}\\]+/giu,
		`$1${REDACTED}`,
	],
];

/** `text` with the secrets it is known to hold replaced. */
export function redactSecrets(text: string): string {
	return SECRET_PATTERNS.reduce((redacted, [pattern, replacement]) => redacted.replace(pattern, replacement), text);
}

/** The message of whatever was thrown, redacted. */
export function redactedErrorText(error: unknown): string {
	return redactSecrets(error instanceof Error ? error.message : String(error));
}

/** The first `maxChars` of `text`, redacted. */
export function redactedStart(text: string, maxChars: number): string {
	// A word cut in two by the window goes: it may be half a secret.
	const looked = text.length > WINDOW_CHARS ? withoutLastWord(text.slice(0, WINDOW_CHARS)) : text;
	return redactSecrets(looked).slice(0, maxChars);
}

const WHITESPACE = /\s/u;

/** `text` up to and with its last whitespace; empty without one. */
function withoutLastWord(text: string): string {
	// Not `/\S+$/u`: it tries every start within a long word, which takes seconds for one as long as the window.
	let end = text.length;
	while (end > 0 && !WHITESPACE.test(text.charAt(end - 1))) end -= 1;
	return text.slice(0, end);
}

/** The last `maxChars` of `text`, redacted. */
export function redactedEnd(text: string, maxChars: number): string {
	const looked = text.length > WINDOW_CHARS ? text.slice(-WINDOW_CHARS).replace(/^\S+/u, "") : text;
	return redactSecrets(looked).slice(-maxChars);
}

/** Keeps the end of a stream of text for `redactedEnd`: `before` with `chunk`, no longer than it needs. */
export function appendForRedaction(before: string, chunk: string): string {
	// One more than the window, so that `redactedEnd` sees the start was cut off.
	return (before + chunk).slice(-WINDOW_CHARS - 1);
}
