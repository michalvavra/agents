// The plugin's texts: every key renders in every language, as sentences of Pi's style.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { messages } from "../messages.ts";

describe("the plugin's messages", () => {
	// The docs name `checkCatalog(messages)` for this, which `/v1/testing` 1.12.0 doesn't export.
	it("have a text for every key in every language", () => {
		const languages = messages.translations.map((translation) => Object.keys(translation.messages).toSorted());
		assert.ok(languages.length > 0);
		for (const keys of languages) assert.deepEqual(keys, languages[0]);
		for (const translation of messages.translations) {
			for (const [key, value] of Object.entries(translation.messages)) {
				assert.equal(typeof value, "string", key);
				assert.match(String(value), /^\S(?:.*\S)?$/u, key);
				assert.doesNotMatch(String(value), /\.\.\./u, `${key}: "…" is one character`);
			}
		}
	});
});
