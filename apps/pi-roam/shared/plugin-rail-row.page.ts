// "Plugin" in the real sidebar of a whole Pi: which rows say it, that it looks and stands as the words Pi Roam writes
// there itself (where two things share a name), that those win, and that a row's menu button takes its place. It fails
// when Pi Roam stops drawing a row's `line`, or draws its own words in another way.

import "./test-home.ts";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { DESKTOP, openPage, owner, thingsStore } from "@earendil-works/pi-roam/v1/testing";

const REPOSITORY = fileURLToPath(new URL("..", import.meta.url));
const LONG_NAME = "Microsoft 365 of the whole company and everyone who has ever worked with it";

// The plugins must find neither this person's CLIs nor their sign-ins. The home folder is the test's own.
Object.assign(process.env, {
	PI_CLAUDE_CODE_COMMAND: join(homedir(), "claude"),
	PI_CLAUDE_CODE_CONFIG_DIR: homedir(),
	PI_ANTIGRAVITY_COMMAND: join(homedir(), "agy"),
});

/** A thing's row as it is drawn: what it says beside its name, how that looks, and where the two stand. */
type DrawnRow = {
	readonly name: string;
	readonly words: string;
	readonly look: string;
	readonly nameEnd: number;
	readonly wordsStart: number;
	readonly wordsEnd: number;
};

/** Reads the rows of all things the sidebar shows, as `DrawnRow`s. */
const READ_ROWS = `[...document.querySelectorAll("[data-coding-thing]")].map((link) => {
	const name = link.querySelector("[data-coding-row-name]");
	const texts = document.createTreeWalker(link.parentElement, NodeFilter.SHOW_TEXT);
	const beside = [];
	while (texts.nextNode()) if (!link.contains(texts.currentNode)) beside.push(texts.currentNode);
	const words = beside[0]?.parentElement;
	const { fontFamily, fontSize, fontWeight, lineHeight, color } = words ? getComputedStyle(words) : {};
	const box = words?.getBoundingClientRect();
	return {
		name: name.textContent,
		words: beside.map((text) => text.data).join(""),
		look: [fontFamily, fontSize, fontWeight, lineHeight, color].join(),
		nameEnd: name.getBoundingClientRect().right,
		wordsStart: box?.left ?? 0,
		wordsEnd: box?.right ?? 0,
	};
})`;

/**
 * The sidebar of a Pi with this repository's plugins, all of Global's things shown. Among them is a document named as
 * Pi Roam's own Backup, so Pi Roam says at its row what it is; `renameDocument` gives it another name.
 */
async function openSidebar(t: TestContext) {
	const page = await openPage({ plugins: [REPOSITORY], as: owner, viewport: DESKTOP }, context);
	t.after(() => page.close(context));
	const things = await thingsStore(page.server.host, context);
	const [workspace, by] = [things.pi, { kind: "manual" }] as const;
	const made = { workspace, kind: DocumentKind.name, name: "Backup", input: {}, by };
	const document = await things.make(made, context);
	const renamed = (await things.placesIn(workspace, context)).find(({ name }) => name === "Microsoft 365");
	assert.ok(renamed !== undefined);
	await things.rename({ thing: renamed.thing, name: LONG_NAME }, context);
	const { browser } = page;
	await page.open("/?app=pi.coding.app");
	await browser.click("[data-coding-things-switch=content]");
	// The model providers are a group.
	await browser.click('[data-coding-things-group*="provider"]');
	await browser.wait(`${READ_ROWS}.some(({ name }) => name === "Antigravity")`);
	return { browser, renameDocument: (name: string) => things.rename({ thing: document, name }, context) };
}

it("ends the rows of these plugins' things with \"Plugin\", as Pi Roam's own words", async (t) => {
	const { browser, renameDocument } = await openSidebar(t);
	const rows = await browser.evaluate<DrawnRow[]>(READ_ROWS);
	const said = rows.filter(({ words }) => words !== "").map(({ name, words }) => `${name}: ${words}`);
	assert.deepEqual(said.sort(), [
		"Antigravity: Plugin",
		"Backup: Document",
		"Claude Code: Plugin",
		`${LONG_NAME}: Plugin`,
		"Usage: Plugin",
	]);
	const own = rows.find(({ words }) => words === "Document");
	assert.ok(own !== undefined);
	for (const { name, words, look, nameEnd, wordsStart, wordsEnd } of rows) {
		if (words === "") continue;
		assert.equal(look, own.look, name);
		assert.equal(wordsEnd, own.wordsEnd, name);
		assert.ok(nameEnd <= wordsStart, `${name} ends before its words`);
	}
	await renameDocument("Claude Code");
	await browser.wait(`${READ_ROWS}.some(({ name, words }) => name === "Claude Code" && words === "Custom provider")`);

	// On hover the row's menu button takes the place of its words.
	const link = '[...document.querySelectorAll("[data-coding-thing]")].find((row) => row.textContent === "Usage")';
	/** How visible the row's words and its menu button are. */
	const shown = `((link) => {
		const line = link.parentElement;
		const opacityOf = (part) => (part === line ? 1 : getComputedStyle(part).opacity * opacityOf(part.parentElement));
		const words = [...line.querySelectorAll("span")].findLast((part) => part.textContent === "Plugin");
		return [words, line.querySelector("button")].map(opacityOf).join();
	})(${link})`;
	assert.equal(await browser.evaluate(shown), "1,0");
	const { x, y } = await browser.evaluate<{ x: number; y: number }>(
		`(({ x, y }) => ({ x: x + 5, y: y + 5 }))(${link}.getBoundingClientRect())`,
	);
	await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
	await browser.wait(`${shown} === "0,1"`);
});
