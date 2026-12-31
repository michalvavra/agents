// The plugin's texts: every key renders in every language, as sentences of Pi's style. And which one Settings and a
// refused request tell a person, by the CLI's status. Pure.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ClaudeCodeCliStatus } from "../contract.ts";
import { cliStatusHint, messages } from "../messages.ts";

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

const status = (change: Partial<ClaudeCodeCliStatus>): ClaudeCodeCliStatus => ({
	checking: false,
	available: true,
	loggedIn: false,
	subscription: false,
	...change,
});

describe("the CLI status hint", () => {
	for (const [rule, given, hint] of [
		["says how to install a missing CLI, not to log in", status({ available: false }), "installInstructions"],
		["says how to log in to an installed CLI", status({}), "loginInstructions"],
		["says nothing during the first check", status({ checking: true, available: false }), undefined],
		["says nothing once logged in", status({ loggedIn: true }), undefined],
		["leaves an unreadable status to its detail", status({ diagnostic: true, detail: "boom" }), undefined],
	] as const) {
		it(rule, () => assert.equal(cliStatusHint(given), hint));
	}
});
