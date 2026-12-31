// The plugin's texts: every key has one, and a second catalog renders in their place. Pi Roam 1.12.0 keeps its own check
// of this (`checkCatalog`) out of `/v1/testing`, so it is written out here. Then what Settings says for each state a check
// can find: pure.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { plugin } from "@earendil-works/pi-roam/v1";
import { cliStatusTexts, messages } from "../messages.ts";

type MessageKey = Parameters<typeof messages>[0];

/** Asserts that every key of `catalog` renders its text, and another language's catalog in its place. */
function checkCatalog(catalog: typeof messages): void {
	const own = catalog.translations[0]?.messages;
	assert.ok(own !== undefined);
	// Its keys are the catalog's: `Object.keys` answers them as plain text.
	const keys = Object.keys(own) as MessageKey[];
	assert.ok(keys.length > 0);
	for (const key of keys) assert.ok(catalog(key).length > 0 && catalog(key) !== key, `${key} has a text`);
	const other = Object.fromEntries(keys.map((key) => [key, `xx ${key}`]));
	const both = plugin(catalog.namespace).messages({ de: other, en: own });
	for (const key of keys) assert.equal(both(key), `xx ${key}`);
}

describe("the Antigravity provider's messages", () => {
	it("have a text for every key, and a second catalog renders in their place", () => checkCatalog(messages));
});

describe("the CLI's status texts", () => {
	it("claim a login only where there is one, and ask for one only where there is none", () => {
		const installed = { checking: false, available: true };
		const failed = { ...installed, detail: "network down" };
		assert.deepEqual(
			[
				cliStatusTexts({ checking: true, available: false, loggedIn: false }),
				cliStatusTexts({ checking: false, available: false, loggedIn: false }),
				cliStatusTexts({ ...installed, loggedIn: false }),
				cliStatusTexts({ ...installed, loggedIn: true }),
				cliStatusTexts({ ...failed, loggedIn: true }),
				cliStatusTexts({ ...failed, loggedIn: false }),
			],
			[
				{ line: "checking", login: "loginUnknown" },
				{ line: "statusMissing", login: "loggedOut", todo: "installInstructions" },
				{ line: "signedOut", login: "loggedOut", todo: "loginInstructions" },
				{ line: "signedIn", login: "loggedIn" },
				{ line: "signedIn", login: "loggedIn" },
				{ line: "statusUnreadable", login: "loginUnknown" },
			],
		);
	});
});
