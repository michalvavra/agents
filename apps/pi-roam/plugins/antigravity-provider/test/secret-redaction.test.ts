// What is taken out of agy's output before anyone sees it: pure.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { redactSecrets } from "../secret-redaction.ts";

describe("redaction", () => {
	it("takes out tokens, keys and logins, and leaves the words around them", () => {
		for (const [text, redacted] of [
			["token ya29.abcdefghijklmnop end", "token <redacted> end"],
			["key AIzaSyA1234567890", "key <redacted>"],
			["Bearer abcdef0123456789", "Bearer <redacted>"],
			['{"refresh_token":"abc"}', '{"refresh_token":"<redacted>"}'],
			["https://ann:pw@example.com/x", "https://<redacted>@example.com/x"],
			["Cookie: a=b; c=d", "Cookie: <redacted>"],
			["network down", "network down"],
		] as const) {
			assert.equal(redactSecrets(text), redacted);
		}
	});
});
