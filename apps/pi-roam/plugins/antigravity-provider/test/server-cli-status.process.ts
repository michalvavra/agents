// The CLI's status as an open page follows it, from before the first check to its end: over a client's link, because a
// change Chord can't compare is dropped there while the server has it. What each check shows is in
// `antigravity-catalog.test.ts`.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { within } from "@earendil-works/pi-roam/v1/testing";
import { AntigravityProviderKind } from "../contract.ts";
import { caseFolder, FAKE_AGY } from "./agy-test-run.ts";
import { providerServer, setCaseEnv } from "./provider-server.ts";

const INSTALLED = { checking: false, available: true, path: FAKE_AGY };

describe("an open Settings page's CLI status", () => {
	for (const [state, mode, expected] of [
		["ready without a version, an account or a plan", "nameless", { ...INSTALLED, loggedIn: true }],
		[
			"failed",
			"broken",
			{ ...INSTALLED, version: "9.9.9", loggedIn: true, account: "ann@example.com", detail: "network down" },
		],
	] as const) {
		it(`goes from checking to ${state}`, async (t) => {
			const release = path.join(caseFolder(t), "list");
			setCaseEnv(t, { FAKE_AGY_LIST_RELEASE: release });
			const { server, store, maker, provider } = await providerServer(t, mode);
			const page = await server.client(maker, context);
			const at = { workspace: store.pi, thing: provider };
			const held = await page.get(AntigravityProviderKind.contract, at, context);
			const watch = await held.cliStatus.watch(context);
			assert.deepEqual(watch.value, { checking: true, available: false, loggedIn: false });
			await watch.stop();
			const changed = until(held.cliStatus, ({ checking }) => !checking, within("the check's status", context));
			fs.writeFileSync(release, "");
			assert.deepEqual(await changed, expected);
		});
	}
});
