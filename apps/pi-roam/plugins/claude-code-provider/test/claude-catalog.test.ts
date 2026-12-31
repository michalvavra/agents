// The catalog's steps: which event offers, keeps or takes away models. And what a saved catalog's file has to hold:
// anything else counts as none, so the catalog starts as without one. A refresh of the served catalog is in
// `server.process.ts`.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	type ClaudeCatalogEvent,
	type ClaudeCatalogState,
	cliStatusOf,
	INITIAL_CATALOG_STATE,
	nextCatalogState,
	type SavedClaudeCatalog,
	savedCatalogFile,
} from "../claude-catalog.ts";
import type { ClaudeCliCheck } from "../claude-cli.ts";
import { claudeModelOfRow, fallbackClaudeModels } from "../claude-models.ts";
import { cliStatusHint } from "../messages.ts";
import { ANTHROPIC_MODELS, testFolder } from "./claude-fixture.ts";

const FALLBACK = fallbackClaudeModels(ANTHROPIC_MODELS);
const DISCOVERED = [
	claudeModelOfRow({ value: "sonnet", displayName: "Sonnet", description: "Efficient" }, ANTHROPIC_MODELS),
];
const AT = ids.epochMs(1000);
const SIGNED_IN: ClaudeCliCheck = { kind: "signedIn", command: "/bin/claude", account: "ann@example.com", plan: "max" };
const BROKEN: ClaudeCliCheck = { kind: "unreadable", command: "/bin/claude", detail: "boom" };

const checked = (cli: ClaudeCliCheck): ClaudeCatalogEvent => ({
	kind: "checked",
	cli,
	version: "2.1.358",
	fallback: FALLBACK,
});
const listed: ClaudeCatalogEvent = { kind: "listed", models: DISCOVERED, at: AT };
const failed: ClaudeCatalogEvent = { kind: "failed", reason: "network down" };

const after = (...events: ClaudeCatalogEvent[]): ClaudeCatalogState =>
	events.reduce(nextCatalogState, INITIAL_CATALOG_STATE);

const LISTED_STATE: ClaudeCatalogState = {
	cli: SIGNED_IN,
	version: "2.1.358",
	models: DISCOVERED,
	refreshedAt: { kind: "refreshed", at: AT },
	problem: undefined,
};

describe("the catalog's next state", () => {
	it("offers the fallback models once signed in, then the listed ones", () => {
		assert.deepEqual(after(checked(SIGNED_IN)), {
			...LISTED_STATE,
			models: FALLBACK,
			refreshedAt: { kind: "never" },
		});
		assert.deepEqual(after(checked(SIGNED_IN), listed), LISTED_STATE);
	});

	it("keeps the listed models during a refresh, when it fails, and when the status can't be read (D2)", () => {
		assert.deepEqual(after(checked(SIGNED_IN), listed, checked(SIGNED_IN)), LISTED_STATE);
		const failure = after(checked(SIGNED_IN), listed, checked(SIGNED_IN), failed);
		assert.deepEqual(failure, { ...LISTED_STATE, problem: "network down" });
		assert.deepEqual(nextCatalogState(failure, listed), LISTED_STATE, "the next list clears the problem");
		assert.deepEqual(after(checked(SIGNED_IN), listed, checked(BROKEN)), { ...LISTED_STATE, cli: BROKEN });
	});

	it("keeps the fallback models when the first discovery fails", () => {
		const { models, refreshedAt, problem } = after(checked(SIGNED_IN), failed);
		assert.deepEqual([models, refreshedAt, problem], [FALLBACK, { kind: "never" }, "network down"]);
	});

	it("takes the models away once Claude Code is logged out or gone", () => {
		for (const cli of [{ kind: "missing" }, { kind: "signedOut", command: "/bin/claude" }] as const) {
			const { models, refreshedAt } = after(checked(SIGNED_IN), listed, checked(cli));
			assert.deepEqual([models, refreshedAt], [[], { kind: "never" }], cli.kind);
		}
	});
});

describe("the CLI status shown", () => {
	const NOT_LOGGED_IN = { checking: false, available: true, loggedIn: false, subscription: false };

	it("is that of the last check", () => {
		assert.deepEqual(cliStatusOf(INITIAL_CATALOG_STATE), { ...NOT_LOGGED_IN, checking: true, available: false });
		assert.deepEqual(cliStatusOf(after(checked(SIGNED_IN), failed)), {
			checking: false,
			available: true,
			loggedIn: true,
			subscription: true,
			version: "2.1.358",
			path: "/bin/claude",
			account: "ann@example.com",
			plan: "Max",
			detail: "network down",
		});
	});

	it("never has an undefined field, which Chord can't send", () => {
		const signedIn: ClaudeCliCheck = {
			kind: "signedIn",
			command: "/bin/claude",
			account: undefined,
			plan: undefined,
		};
		const checks: ClaudeCliCheck[] = [
			{ kind: "missing" },
			{ kind: "signedOut", command: "/bin/claude" },
			{ kind: "unreadable", detail: "boom" },
			signedIn,
		];
		const states = checks.map((cli) => after({ kind: "checked", cli, fallback: FALLBACK }));
		for (const state of [INITIAL_CATALOG_STATE, after(failed), ...states]) {
			const undefinedFields = Object.entries(cliStatusOf(state)).filter(([, value]) => value === undefined);
			assert.deepEqual(undefinedFields, [], state.cli?.kind);
		}
	});

	it("is unreadable, not logged out, when the check failed or never ended", () => {
		const broken = { ...NOT_LOGGED_IN, version: "2.1.358", path: "/bin/claude", detail: "boom", diagnostic: true };
		assert.deepEqual(cliStatusOf(after(checked(BROKEN))), broken);
		const { detail, diagnostic } = cliStatusOf(after(failed));
		assert.deepEqual([detail, diagnostic], ["network down", true]);
	});

	it("says how to install a missing CLI and how to log in to a logged-out one, and nothing otherwise", () => {
		const hintAfter = (...events: ClaudeCatalogEvent[]) => cliStatusHint(cliStatusOf(after(...events)));
		assert.equal(hintAfter(), undefined, "the first check still runs");
		assert.equal(hintAfter(checked({ kind: "missing" })), "installInstructions");
		assert.equal(hintAfter(checked({ kind: "signedOut", command: "/bin/claude" })), "loginInstructions");
		assert.equal(hintAfter(checked(SIGNED_IN)), undefined);
		assert.equal(hintAfter(checked(BROKEN)), undefined, "its detail says it");
	});
});

const ROW = { value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus", description: "Capable" };
const CATALOG: SavedClaudeCatalog = { rows: [ROW], refreshedAt: ids.epochMs(1000), plan: "max", planTier: "max_20x" };

describe("the saved catalog", () => {
	it("is read as it was written, in the plugin's own cache folder", async (t) => {
		const file = savedCatalogFile(await testFolder(t));
		assert.equal(await file.read(), undefined);
		await file.write(CATALOG);
		assert.deepEqual(await file.read(), CATALOG);
	});

	it("is none for a file of another shape, and leaves out rows that name no model", async (t) => {
		const folder = await testFolder(t);
		const file = savedCatalogFile(folder);
		await file.write(CATALOG);
		const path = join(folder, "michalvavra.claude-code-provider", "catalog.json");
		for (const stored of [
			null,
			[],
			{ rows: "none", refreshedAt: 1000 },
			{ ...CATALOG, refreshedAt: "yesterday" },
			{ ...CATALOG, plan: 20 },
			{ ...CATALOG, rows: [] },
			{ ...CATALOG, rows: [{ value: 1 }] },
		]) {
			await writeFile(path, JSON.stringify(stored));
			assert.equal(await file.read(), undefined, JSON.stringify(stored));
		}
		await writeFile(path, JSON.stringify({ ...CATALOG, rows: [{ value: 1 }, ROW] }));
		assert.deepEqual(await file.read(), CATALOG);
	});
});
