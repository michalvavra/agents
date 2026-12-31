// A session's conversation on a whole server with a real worker: Pi stores each answer and gives it back with the next
// request, and agy has to know it again. Only the real way through Pi's store can prove that.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { caseFolder } from "./agy-test-run.ts";
import { providerServer, providerSession, setCaseEnv } from "./provider-server.ts";

describe("a session's conversation", () => {
	it("stays with one agy process over messages and tool calls, each told only what is new", async (t) => {
		const log = path.join(caseFolder(t), "log");
		setCaseEnv(t, { FAKE_AGY_LOG: log });
		const { send, answers } = await providerSession(await providerServer(t));
		const texts = ["First question", "Second question", "Third question"];
		for (const [at, text] of texts.entries()) {
			await send(text);
			await answers(at + 1);
		}
		// The server's own checks start agy too, for the plan; they ask nothing.
		const lines = fs.readFileSync(log, "utf8").trim().split("\n");
		const prompts = lines
			.map((line) => JSON.parse(line) as { readonly prompt?: readonly { readonly text: string }[] })
			.flatMap(({ prompt }) => (prompt === undefined ? [] : [prompt[0]?.text ?? ""]));
		const asked = prompts.map((prompt) => texts.filter((text) => prompt.includes(text)));
		assert.deepEqual(
			asked,
			texts.map((text) => [text]),
		);
	});
});
