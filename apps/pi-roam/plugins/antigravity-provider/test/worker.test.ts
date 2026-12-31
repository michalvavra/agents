// The worker facet as a session's worker loads it: the provider it gives, and that its end takes the processes along. An
// apply ends the facet the same way.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids, testPlugin } from "@earendil-works/pi-roam/v1/testing";
import type { TranscriptContext } from "@earendil-works/pi-roam/v1/worker";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { agyModelDefinition } from "../agy-models.ts";
import { AntigravityProviderKind } from "../contract.ts";
import { caseFolder, FAKE_AGY, READ_TOOL, systemMessage, userMessage } from "./agy-test-run.ts";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));

describe("the worker facet", () => {
	it("streams through agy, and leaves no process, folder or port once it ends", async (t) => {
		const log = path.join(caseFolder(t), "log");
		const worker = await testPlugin(PLUGIN, { kind: "worker", session: ids.session("s1") }, context);
		let home: string;
		let url: string;
		try {
			const [entry] = worker.contributions(ModelProviderCode).flatMap(({ value }) => value);
			assert.equal(entry?.kind, AntigravityProviderKind.name);
			const provider = await entry.load();
			const model = agyModelDefinition({ id: "solo", name: "Solo", levels: [] });
			// The brand says only that pi-ai normalized the messages, as these are.
			const transcript = { messages: [systemMessage("", [READ_TOOL]), userMessage("Hi")] } as TranscriptContext;
			const env = { PI_ANTIGRAVITY_COMMAND: FAKE_AGY, FAKE_AGY_LOG: log };
			const answer = await provider.streamSimple(model, transcript, { sessionId: "a", env }).result();
			assert.equal(answer.stopReason, "toolUse", answer.errorMessage);
			home = (JSON.parse(fs.readFileSync(log, "utf8").split("\n")[0] ?? "") as { start: string }).start;
			const config = JSON.parse(fs.readFileSync(path.join(home, "config/mcp_config.json"), "utf8"));
			url = config.mcpServers.pi_roam.serverUrl;
			assert.equal((await fetch(url)).status, 405, "the bridge listens");
		} finally {
			await worker.close(context);
		}
		assert.equal(fs.existsSync(home), false);
		await assert.rejects(fetch(url), "nothing listens");
	});
});
