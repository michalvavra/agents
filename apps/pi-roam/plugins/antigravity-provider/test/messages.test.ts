// The plugin's texts: every key has one, and a second catalog renders in their place. Pi Roam 1.12.0 keeps its own check
// of this (`checkCatalog`) out of `/v1/testing`, so it is written out here.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { plugin } from "@earendil-works/pi-roam/v1";
import { messages } from "../messages.ts";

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
