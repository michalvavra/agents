// The worker facet as a Pi builds it: the provider it contributes answers through a process whose inert MCP server is
// the plugin's own file, found from the built facet. A built facet asks Anthropic and nobody else, so the fake CLI prints
// this answer itself, without a request; `claude.live.ts` runs the facet against the real one.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids, testPlugin } from "@earendil-works/pi-roam/v1/testing";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { fallbackClaudeModels } from "../claude-models.ts";
import { ClaudeCodeProviderKind } from "../contract.ts";
import { ANTHROPIC_MODELS, fakeClaudeCommand, testFolder } from "./claude-fixture.ts";

it("contributes the kind's provider, whose turns list Pi's tools with the plugin's own script", async (t) => {
	const command = await fakeClaudeCommand(await testFolder(t));
	const root = fileURLToPath(new URL("../", import.meta.url));
	const worker = await testPlugin(root, { kind: "worker", session: ids.session("s1") }, context);
	t.after(() => worker.close(context));
	const [code, ...others] = worker.contributions(ModelProviderCode).flatMap(({ value }) => value);
	assert.deepEqual([code?.kind, others], [ClaudeCodeProviderKind.name, []]);
	const provider = await code!.load();
	const tool = { name: "probe", description: "Probe", parameters: { type: "object" } };
	const messages = [
		{ role: "system", content: "system", toolsAdded: [tool], timestamp: 0 },
		{ role: "user", content: "Run the probe", timestamp: 1 },
	];
	// pi-ai brands the contexts it makes.
	const answer = provider.streamSimple(
		fallbackClaudeModels(ANTHROPIC_MODELS)[0]!,
		{ messages } as unknown as TranscriptContext,
		{ env: { PI_CLAUDE_CODE_COMMAND: command, FAKE_TURN: "direct" } },
	);
	const { content, errorMessage } = await answer.result();
	assert.equal(errorMessage, undefined);
	assert.deepEqual(content, [{ type: "toolCall", id: "tool_fake", name: "probe", arguments: { query: "*" } }]);
});
