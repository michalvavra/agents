// The plugin's texts: every key has one, and a second catalog renders in its place. Pi Roam's own `checkCatalog` says the
// same but is not in its package (1.12.0), so the check is here.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Catalog, plugin } from "@earendil-works/pi-roam/v1";
import { messages } from "../messages.ts";

type TranslateByKey = (key: string, ...values: unknown[]) => string;

/** Each text of `catalog` by its key as `translate` renders it, one that takes values given `1` for each. */
function renderedTexts(catalog: Catalog, translate: TranslateByKey) {
	return Object.fromEntries(
		Object.entries(catalog).map(([key, text]) => {
			const values = Array.from({ length: typeof text === "function" ? text.length : 0 }, () => 1);
			return [key, translate(key, ...values)];
		}),
	);
}

describe("messages", () => {
	it("has every text, and takes a translation of each", () => {
		const [own] = messages.translations;
		assert.ok(own);
		const keys = Object.keys(own.messages);
		// Typed key by key; the case goes over all of them.
		const texts = renderedTexts(own.messages, messages as unknown as TranslateByKey);
		assert.deepEqual(
			keys.filter((key) => texts[key] === "" || texts[key] === key),
			[],
		);
		const german: Catalog = Object.fromEntries(
			Object.entries(own.messages).map(([key, text]) => [
				key,
				typeof text === "function" ? () => `de ${key}` : `de ${key}`,
			]),
		);
		const both = plugin(messages.namespace).messages({ de: german, en: own.messages });
		assert.deepEqual(
			// The same.
			renderedTexts(own.messages, both as unknown as TranslateByKey),
			Object.fromEntries(keys.map((key) => [key, `de ${key}`])),
		);
	});
});
