// The plugin's texts: every key has one, and a second catalog renders in its place. Pi Roam 1.12.0 doesn't export its
// own `checkCatalog` from `/v1/testing`, so the same check stands here.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { it } from "node:test";
import { type Catalog, type Messages, plugin } from "@earendil-works/pi-roam/v1";
import { messages } from "../messages.ts";

/** Asserts that every key of `messages`' own catalog renders a text, and that a second catalog renders instead. */
function checkCatalog(messages: Messages<string, Catalog>): void {
	const [own] = messages.translations;
	assert.ok(own !== undefined, `${messages.namespace}: a catalog`);
	const keys = Object.keys(own.messages);
	const second: Catalog = Object.fromEntries(
		keys.map((key) => [key, typeof own.messages[key] === "function" ? () => `xx ${key}` : `xx ${key}`]),
	);
	const both = plugin(messages.namespace).messages({ de: second, en: own.messages });
	/** Any key's text, `1` for each of its values: a loop over the keys has no key's own arguments. */
	const render = (from: unknown, key: string) => {
		const text = own.messages[key];
		const values = Array.from({ length: typeof text === "function" ? text.length : 0 }, () => 1);
		return (from as (key: string, ...values: readonly unknown[]) => string)(key, ...values);
	};
	for (const key of keys) {
		const text = render(messages, key);
		assert.ok(text.length > 0 && text !== key, `${messages.namespace}.${key} has a text`);
		assert.equal(render(both, key), `xx ${key}`);
	}
}

it("has every text", () => checkCatalog(messages));
