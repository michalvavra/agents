// An apply of the plugin under a session's turn, on a whole server with a real worker: the turn's agy goes with the old
// code, so Pi has to ask again, and find the provider and its model there when it does.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { caseFolder, eventually } from "./agy-test-run.ts";
import { providerServer, providerSession, setCaseEnv } from "./provider-server.ts";

/** Longer than Pi waits before it asks again (2 seconds). */
const SLOW_START_MS = 3_000;

describe("an apply during a turn", () => {
	it("leaves the turn answered, though the new code starts slowly and still checks the CLI", async (t) => {
		const folder = caseFolder(t);
		const [log, release] = [path.join(folder, "log"), path.join(folder, "release")];
		setCaseEnv(t, { FAKE_AGY_LOG: log, FAKE_AGY_RELEASE: release });
		const at = await providerServer(t, "slow");
		const { server, edit } = at;
		const { send, answers } = await providerSession(at);
		const prompts = () => fs.readFileSync(log, "utf8").match(/^\{"prompt"/gm)?.length ?? 0;

		await send("One");
		await eventually(() => prompts() === 1);
		// From here on the CLI doesn't list its models: the new code has only the ones saved.
		setCaseEnv(t, { FAKE_AGY_LIST_RELEASE: path.join(folder, "never") });
		edit("server.ts", (source) => `${source}\nexport const APPLIED = true;\n`);
		// Last in the part, whose own step then owns the processes meanwhile, as it does from the start of the real one.
		const slowStep = `\t\tpart.open(() => new Promise((resolve) => setTimeout(resolve, ${SLOW_START_MS})), () => {});\n`;
		edit("worker.ts", (source) => source.replace(/\t\}\);\n\}\);\n$/, (end) => `${slowStep}${end}`));
		const { steps } = await server.apply(context);
		assert.deepEqual(
			steps.map(({ name }) => name),
			["server", "workers", "web"],
		);
		fs.writeFileSync(release, "");

		const answer = `${"x".repeat(200)}Done.`;
		assert.deepEqual(await answers(1), [answer]);
		assert.equal(prompts(), 2, "cut off once, asked again once");
		await send("Two");
		assert.deepEqual(await answers(2), [answer, answer], "a new message is answered too");
	});
});
