// The catalog's states from one check to the next, and who a shared check runs for: pure, the CLI a function.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgyCheck } from "../agy-check.ts";
import {
	CatalogChecks,
	type CatalogState,
	cliStatusOf,
	modelCatalogOf,
	nextCatalogState,
	UNCHECKED_CATALOG,
} from "../antigravity-catalog.ts";

const models = [{ id: "solo", name: "Solo", levels: [] }];
const known = { command: "/bin/agy", version: "9.9.9" };
const LISTED: AgyCheck = { ...known, kind: "listed", account: "ann@example.com", plan: "Pro", models };
const FAILED: AgyCheck = { ...known, kind: "failed", account: "ann@example.com", detail: "network down" };

describe("the catalog's state", () => {
	it("keeps the models over a failure, and drops them with the login or the CLI", () => {
		const listed = nextCatalogState(UNCHECKED_CATALOG, LISTED);
		assert.equal(listed.refreshedAt.kind, "refreshed");
		assert.deepEqual(nextCatalogState(listed, FAILED), { ...listed, check: FAILED });
		for (const check of [{ ...known, kind: "loggedOut" }, { kind: "missing" }] satisfies AgyCheck[]) {
			assert.deepEqual(nextCatalogState(listed, check), { check, models: [], refreshedAt: { kind: "none" } });
		}
	});

	it("says it was never refreshed, and that it can't list, while only failures came", () => {
		const failed = nextCatalogState(UNCHECKED_CATALOG, FAILED);
		assert.deepEqual(failed.refreshedAt, { kind: "never" });
		const catalog = modelCatalogOf(failed);
		assert.deepEqual([catalog.kind, catalog.kind === "failed" && catalog.details], ["failed", "network down"]);
		const kept = nextCatalogState(nextCatalogState(UNCHECKED_CATALOG, LISTED), FAILED);
		assert.deepEqual(modelCatalogOf(kept), { kind: "listed" });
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
	const checks = new CatalogChecks(state, (ended) => {
		const answer = Promise.withResolvers<AgyCheck>();
		ended.addEventListener("abort", () => answer.reject(ended.reason), { once: true });
		asked.push(answer);
		return answer.promise;
	});
	return { state, asked, checks };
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
