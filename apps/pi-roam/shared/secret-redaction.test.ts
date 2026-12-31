// What is taken out of a CLI's or a server's words before anyone sees them, and what must stay. Pure.

import "./test-home.ts";
import assert from "node:assert/strict";
import { it } from "node:test";
import { type AssistantMessage, isRetryableAssistantError } from "@earendil-works/pi-ai";
import {
	appendForRedaction,
	redactedEnd,
	redactedErrorText,
	redactedStart,
	redactSecrets,
} from "./secret-redaction.ts";

const ANTHROPIC = "sk-ant-oat01-AbCdEfGh_ijklmnop-QRSTUVWX0123456789AA";

it("takes out tokens, keys and logins, and leaves the words around them", () => {
	for (const [text, redacted] of [
		["token ya29.abcdefghijklmnop end", "token <redacted> end"],
		["key AIzaSyA1234567890", "key <redacted>"],
		["Bearer abcdef0123456789", "Bearer <redacted>"],
		['{"refresh_token":"abc"}', '{"refresh_token":"<redacted>"}'],
		["https://ann:pw@example.com/x", "https://<redacted>@example.com/x"],
		["Cookie: a=b; c=d", "Cookie: <redacted>"],
		["network down", "network down"],
		[`invalid token ${ANTHROPIC}, try again`, "invalid token <redacted>, try again"],
		["cut sk-ant-ap", "cut <redacted>"],
		["x-api-key: abc123 refused", "x-api-key: <redacted> refused"],
		['{"x-api-key":"abc123"}', '{"x-api-key":"<redacted>"}'],
		["X-Pi-Roam-Token: abc123 refused", "X-Pi-Roam-Token: <redacted> refused"],
		[
			'{"claudeAiOauth":{"accessToken":"abc","expiresAt":5}}',
			'{"claudeAiOauth":{"accessToken":"<redacted>","expiresAt":5}}',
		],
		['"body":"{\\"access_token\\":\\"abc\\"}"', '"body":"{\\"access_token\\":\\"<redacted>\\"}"'],
		[
			"POST http://127.0.0.1:5123/turn/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_ABCDE/v1/messages failed",
			"POST http://127.0.0.1:5123/turn/<redacted>/v1/messages failed",
		],
		["Authorization: Bearer abc failed", "Authorization: <redacted> failed"],
		['Authorization: Digest username="ann", response="f00"', "Authorization: <redacted>"],
		['{"authorization":"Bearer abc","x":1}', '{"authorization":"<redacted>","x":1}'],
		['{"cookie":"a=b; c=d","x":1}', '{"cookie":"<redacted>","x":1}'],
		["-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\nend", "<redacted-key>\nend"],
		["-----BEGIN PRIVATE KEY-----\nabc", "<redacted-key>"],
		["abc\n-----END PRIVATE KEY-----\nend", "<redacted-key>\nend"],
	] as const) {
		assert.equal(redactSecrets(text), redacted);
	}
	assert.equal(redactedErrorText(new Error(ANTHROPIC)), "<redacted>");
	assert.equal(redactedErrorText(ANTHROPIC), "<redacted>");
});

it("redacts before it cuts, so no part of a secret is left at the edge", () => {
	const half = ANTHROPIC.length / 2;
	const start = `${"x ".repeat(50)}${ANTHROPIC} end`;
	assert.equal(redactedStart(start, 100 + half), `${"x ".repeat(50)}<redacted> end`);
	const end = `start ${ANTHROPIC}${" x".repeat(50)}`;
	assert.equal(redactedEnd(end, 100 + half), `start <redacted>${" x".repeat(50)}`);
});

it("leaves no half of a secret where a very long text or stream is cut for reading", () => {
	// Mostly one secret, so that even the far edge is within what is kept: a dozen characters into the other one, too few
	// to know it by.
	const long = `Cookie: ${"c".repeat(65_515)}\n`;
	const intoSecret = (length: number) => "ya29.".padEnd(length, "s3cr3t");
	assert.doesNotMatch(redactedStart(`${long}${intoSecret(100)}`, 500), /s3cr/u);
	assert.doesNotMatch(redactedEnd(`${intoSecret(100)}\n${long}`, 500), /s3cr/u);
	let kept = "";
	for (const chunk of [intoSecret(100), "\n", long.slice(0, 30_000), long.slice(30_000)]) {
		kept = appendForRedaction(kept, chunk);
	}
	assert.ok(kept.length <= 65_537);
	assert.doesNotMatch(redactedEnd(kept, 500), /s3cr/u);
	assert.equal(redactedEnd(appendForRedaction("", "short"), 500), "short");
});

it("drops a word that reaches past what is looked at, and keeps the words before it", () => {
	const word = "x".repeat(65_536);
	assert.equal(redactedStart(`${word} rest`, 500), "");
	assert.equal(redactedStart(`${word}rest`, 500), "");
	assert.equal(redactedStart(`some words\n${word} rest`, 500), "some words\n");
});

it("keeps the words Pi's retry logic decides by, with a secret on either side of them", () => {
	const retried = (errorMessage: string) =>
		isRetryableAssistantError({ role: "assistant", stopReason: "error", errorMessage } as AssistantMessage);
	const secrets = [
		ANTHROPIC,
		"x-api-key: abc123",
		"x-pi-roam-token=abc123",
		`Authorization: Bearer ${ANTHROPIC}`,
		"Bearer abcdef0123456789",
		'{"access_token":"abc"}',
		"http://127.0.0.1:5123/turn/AbCdEfGhIjKlMnOpQrStUvWxYz/v1/messages",
	];
	for (const [words, retry] of [
		["connection closed", true],
		["connection lost", true],
		["overloaded_error: Overloaded", true],
		["server error (status 529)", true],
		["stream ended before message_stop", true],
		["socket hang up", true],
		["ECONNRESET", true],
		["API Error: 503", true],
		["timed out", true],
		["billing: overloaded", false],
		["quota exceeded, 429", false],
		["bad request", false],
	] as const) {
		for (const secret of secrets) {
			for (const text of [`${words} ${secret}`, `${secret} ${words}`]) {
				const redacted = redactSecrets(text);
				assert.ok(redacted.includes(words), redacted);
				assert.equal(retried(redacted), retry, redacted);
			}
		}
	}
});
