// A signed out model provider as Claude Code and Antigravity are one: it lists no models. Through a real server and a
// session's worker, as what Pi's own list of models makes of it is the point.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { UNNEEDED_BUILT_INS } from "../../../shared/unneeded-built-ins.ts";
import type { AvailableModels } from "../available-models.ts";
import { USAGE_PLUGIN, withUsage } from "./served-usage.ts";

const ACME = fileURLToPath(new URL("../../../test-plugins/acme-models", import.meta.url));

it("tells agents of a signed out provider that lists no models", async () => {
	const server = await testServer(
		{ plugins: [USAGE_PLUGIN, ACME, TEST_MODEL_PROVIDER], leaveOut: UNNEEDED_BUILT_INS },
		context,
	);
	try {
		const harness = await testHarness(server, { plugins: [USAGE_PLUGIN, ACME] }, context);
		try {
			await withUsage(server, await owner(server, context), async (usage, ctx, thing) => {
				await usage.editModelPreferences!({ edit: { kind: "enable", on: true } }, ctx);
				// The holding types a thing by no kind: this one is the Usage thing.
				const isOn = (ref: unknown) => (ref as typeof usage).modelPreferences?.value.enabled === true;
				await harness.held(thing, ({ ref }) => isOn(ref), ctx);
			});
			const code = "return await tools.michalvavra__usage__overview__available_models({});";
			harness.respond([
				fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("Done.")]),
			]);
			assert.equal((await harness.ask("Go", context)).status, "done");
			const text = harness.results().at(-1)?.text ?? "";
			const answer = JSON.parse(text.slice(text.indexOf("{"))) as AvailableModels;
			assert.deepEqual(
				answer.skipped.map(({ limitGroup, state, count, reason }) => [limitGroup, state, count, reason]),
				[["Acme Plan", "signedOut", 0, "Acme Plan needs a person to sign in again"]],
			);
			assert.ok(answer.askFirst.length > 0, "the provider beside it is offered as ever");
		} finally {
			await harness.close(context);
		}
	} finally {
		await server.close(context);
	}
});
