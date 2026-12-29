// An apply of the plugin under a session's turn, on a whole server with a real worker: the turn's agy goes with the old
// code, so Pi has to ask again, and find the provider and its model there when it does.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, sessionOf, until } from "@earendil-works/pi-roam/v1";
import { type ControlAnswer, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, within } from "@earendil-works/pi-roam/v1/testing";
import { AntigravityProviderKind } from "../contract.ts";
import { caseFolder, eventually } from "./agy-test-run.ts";
import { providerServer, setCaseEnv } from "./provider-server.ts";

/** Longer than Pi waits before it asks again (2 seconds). */
const SLOW_START_MS = 3_000;

describe("an apply during a turn", () => {
	it("leaves the turn answered, though the new code starts slowly and still checks the CLI", async (t) => {
		const folder = caseFolder(t);
		const [log, release] = [path.join(folder, "log"), path.join(folder, "release")];
		setCaseEnv(t, { FAKE_AGY_LOG: log, FAKE_AGY_RELEASE: release });
		const { server, store, maker, provider, edit } = await providerServer(t, "slow");
		const at = { workspace: store.pi, thing: provider };
		const held = await server.host.get(AntigravityProviderKind.contract, at, context);
		await until(held.cliStatus, ({ checking }) => !checking, within("the first check", context));

		const by = { kind: "person", person: maker.person } as const;
		const input = { model: { provider, model: ids.model("solo"), thinking: "off" }, location: null };
		const made = { kind: SessionWorkspace.name, workspace: store.pi, name: "Turns", input, by };
		const session = sessionOf(await store.makeWorkspace(made, context));
		const control = await server.host.get(SessionControl, { session }, context);
		const send = (text: string) =>
			control.send({ text, requestId: text, author: { ...by, name: maker.name } }, context);
		const answers = async (count: number): Promise<string[]> => {
			for (;;) {
				const now: ControlAnswer = await control.answer({ entries: 50 }, context);
				if (now.answers.length >= count) return now.answers.map(({ text }) => text);
				await new Promise((resolve) => setTimeout(resolve, 20));
			}
		};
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
