// The catalog's states from one check to the next, and who a shared check runs for: pure, the CLI a function. Then the
// saved list of models: a file in a folder of the case's.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { AgyCheck } from "../agy-check.ts";
import {
	CatalogChecks,
	type CatalogState,
	cliStatusOf,
	modelCatalogOf,
	nextCatalogState,
	type SavedAgyModels,
	savedCatalogState,
	savedModelsFile,
	UNCHECKED_CATALOG,
} from "../antigravity-catalog.ts";
import { cliStatusTexts } from "../messages.ts";
import { caseFolder } from "./agy-test-run.ts";

const models = [{ id: "solo", name: "Solo", levels: [] }];
const known = { command: "/bin/agy", version: "9.9.9" };
const LISTED: AgyCheck = { ...known, kind: "listed", account: "ann@example.com", plan: "Pro", models };
const FAILED: AgyCheck = { ...known, kind: "failed", account: "ann@example.com", detail: "network down" };
const NAMELESS: AgyCheck = { command: "/bin/agy", kind: "failed", detail: "network down" };

describe("the catalog's state", () => {
	it("keeps the models over a failure, and drops them with the login or the CLI", () => {
		const listed = nextCatalogState(UNCHECKED_CATALOG, LISTED);
		assert.equal(listed.refreshedAt.kind, "refreshed");
		assert.deepEqual(nextCatalogState(listed, FAILED), { ...listed, check: FAILED });
		for (const check of [{ ...known, kind: "loggedOut" }, { kind: "missing" }] satisfies AgyCheck[]) {
			assert.deepEqual(nextCatalogState(listed, check), { check, models: [], refreshedAt: { kind: "never" } });
		}
	});

	it("offers a refresh before any models: it is how a new install or login is found", () => {
		const states = [UNCHECKED_CATALOG, nextCatalogState(UNCHECKED_CATALOG, { kind: "missing" })];
		// The refresh row hides itself, and its button, for `none`.
		for (const { refreshedAt } of states) assert.deepEqual(refreshedAt, { kind: "never" });
	});

	it("claims a login after a failure only when agy named an account or gave models", () => {
		assert.equal(cliStatusOf(nextCatalogState(UNCHECKED_CATALOG, NAMELESS)).loggedIn, false);
		assert.equal(cliStatusOf(nextCatalogState(UNCHECKED_CATALOG, FAILED)).loggedIn, true);
		const listed = nextCatalogState(UNCHECKED_CATALOG, LISTED);
		assert.equal(cliStatusOf(nextCatalogState(listed, NAMELESS)).loggedIn, true);
	});

	it("says it was never refreshed, and that it can't list, while only failures came", () => {
		const failed = nextCatalogState(UNCHECKED_CATALOG, FAILED);
		assert.deepEqual(failed.refreshedAt, { kind: "never" });
		const catalog = modelCatalogOf(failed);
		assert.deepEqual([catalog.kind, catalog.kind === "failed" && catalog.details], ["failed", "network down"]);
		const kept = nextCatalogState(nextCatalogState(UNCHECKED_CATALOG, LISTED), FAILED);
		assert.deepEqual(modelCatalogOf(kept), { kind: "listed" });
	});

	it("starts ready with the models saved before", () => {
		const saved = savedCatalogState("/bin/agy", { models, refreshedAt: ids.epochMs(5) });
		assert.deepEqual([saved.models, saved.refreshedAt], [models, { kind: "refreshed", at: 5 }]);
		const status = { checking: false, available: true, loggedIn: true, path: "/bin/agy" };
		assert.deepEqual(cliStatusOf(saved), status);
	});

	it("shows the CLI as Settings has it", () => {
		const shown = (check: AgyCheck) => cliStatusOf(nextCatalogState(UNCHECKED_CATALOG, check));
		const installed = { checking: false, available: true, version: "9.9.9", path: "/bin/agy" };
		assert.deepEqual(cliStatusOf(UNCHECKED_CATALOG), { checking: true, available: false, loggedIn: false });
		assert.deepEqual(shown({ kind: "missing" }), { checking: false, available: false, loggedIn: false });
		assert.deepEqual(shown({ ...known, kind: "loggedOut" }), { ...installed, loggedIn: false });
		const signedIn = { ...installed, loggedIn: true, account: "ann@example.com" };
		assert.deepEqual(shown(LISTED), { ...signedIn, plan: "Pro" });
		assert.deepEqual(shown(FAILED), { ...signedIn, detail: "network down" });
		// What agy doesn't say is no field: Chord can't send one that is there and undefined.
		const silent = { checking: false, available: true, loggedIn: false, path: "/bin/agy" };
		assert.deepEqual(shown({ command: "/bin/agy", kind: "loggedOut" }), silent);
		assert.deepEqual(shown(NAMELESS), { ...silent, detail: "network down" });
	});

	it("claims a login in Settings only where there is one, and asks for one only where there is none", () => {
		const textsOf = (check: AgyCheck) => cliStatusTexts(cliStatusOf(nextCatalogState(UNCHECKED_CATALOG, check)));
		assert.deepEqual(cliStatusTexts(cliStatusOf(UNCHECKED_CATALOG)), { line: "checking", login: "loginUnknown" });
		const [missing, loggedOut] = [textsOf({ kind: "missing" }), textsOf({ ...known, kind: "loggedOut" })];
		assert.deepEqual(missing, { line: "statusMissing", login: "loggedOut", todo: "installInstructions" });
		assert.deepEqual(loggedOut, { line: "signedOut", login: "loggedOut", todo: "loginInstructions" });
		for (const check of [LISTED, FAILED]) assert.deepEqual(textsOf(check), { line: "signedIn", login: "loggedIn" });
		assert.deepEqual(textsOf(NAMELESS), { line: "statusUnreadable", login: "loginUnknown" });
	});
});

/** Checks whose CLI answers when the case says, or rejects at the object's end as the real one does. */
function heldChecks() {
	const state = {
		value: UNCHECKED_CATALOG,
		set(next: CatalogState) {
			state.value = next;
		},
	};
	const asked: PromiseWithResolvers<AgyCheck>[] = [];
	const saves: unknown[] = [];
	const saved = {
		write: async (list: SavedAgyModels) => void saves.push(list.models),
		remove: async () => void saves.push("removed"),
	};
	const checks = new CatalogChecks(
		state,
		(ended) => {
			const answer = Promise.withResolvers<AgyCheck>();
			ended.addEventListener("abort", () => answer.reject(ended.reason), { once: true });
			asked.push(answer);
			return answer.promise;
		},
		saved,
	);
	return { state, asked, checks, saves };
}

describe("the catalog's checks", () => {
	it("share one check, which outlives a caller that stopped waiting", async () => {
		const { state, asked, checks } = heldChecks();
		const cancelled = AbortSignal.abort(new Error("the caller left"));
		// As Chord leaves a call whose caller went: the call's promise is dropped, the check isn't told.
		const first = Promise.race([checks.check(), Promise.reject(cancelled.reason as Error)]);
		await assert.rejects(first, /the caller left/);
		const second = checks.check();
		assert.equal(asked.length, 1);
		asked[0]!.resolve(LISTED);
		assert.deepEqual(await second, { kind: "done" });
		assert.deepEqual(state.value.models, models);
	});

	it("ask again once the last check ended, also a failed one", async () => {
		const { asked, checks } = heldChecks();
		const first = checks.check();
		asked[0]!.resolve(FAILED);
		assert.deepEqual(await first, { kind: "failed", reason: "network down" });
		const second = checks.check();
		assert.equal(asked.length, 2);
		asked[1]!.resolve(LISTED);
		assert.deepEqual(await second, { kind: "done" });
	});

	it("save the models listed last for the next start: a failure keeps them, a logout removes them", async () => {
		const { asked, checks, saves } = heldChecks();
		for (const [at, check] of [LISTED, FAILED, { ...known, kind: "loggedOut" as const }].entries()) {
			const running = checks.check();
			asked[at]!.resolve(check);
			await running;
		}
		assert.deepEqual(saves, [models, "removed"]);
	});

	it("stop at the object's end, which waits for them, and show nothing of what was under way", async () => {
		const { state, asked, checks } = heldChecks();
		let stopped: unknown;
		void checks.check().then((outcome) => {
			stopped = outcome;
		});
		await checks.end();
		assert.deepEqual(stopped, { kind: "stopped" });
		assert.deepEqual(await checks.check(), { kind: "stopped" });
		assert.equal(asked.length, 1);
		assert.equal(state.value, UNCHECKED_CATALOG);
	});
});

/** Its place in the cache folder: another would lose the list at the update. */
const FOLDER = "michalvavra.antigravity-provider.catalog";

const LIST = {
	models: [{ id: "gemini-x", name: "Gemini X", levels: ["low", "high"] as ("low" | "high")[] }],
	refreshedAt: ids.epochMs(5),
};

describe("the saved models", () => {
	it("are read as they were written, and gone once removed", async (t) => {
		const cacheDir = caseFolder(t);
		const folder = path.join(cacheDir, FOLDER);
		const saved = savedModelsFile(cacheDir);
		assert.equal(await saved.read(), undefined);
		await saved.remove();
		await saved.write(LIST);
		assert.deepEqual(await saved.read(), LIST);
		assert.deepEqual(fs.readdirSync(folder), ["models.json"]);
		await saved.remove();
		assert.equal(await saved.read(), undefined);
	});

	it("count as none when the file is no list of models", async (t) => {
		const cacheDir = caseFolder(t);
		const saved = savedModelsFile(cacheDir);
		await saved.write(LIST);
		for (const text of ["{", "[]", '{"models":[],"refreshedAt":5}', '{"models":[{"id":"a"}],"refreshedAt":5}']) {
			fs.writeFileSync(path.join(cacheDir, FOLDER, "models.json"), text);
			assert.equal(await saved.read(), undefined, text);
		}
	});
});
