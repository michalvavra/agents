// The one-shot path: a transcript without tools, or outside a conversation, as one prompt to a process of its own.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { eventually, fakeAgyRun, READ_TOOL, systemMessage, textOf, userMessage } from "./agy-test-run.ts";

describe("a request without a conversation", { concurrency: 6 }, () => {
	it("answers in a process of its own, which goes", async (t) => {
		const run = fakeAgyRun(t);
		const answer = await run.ask([userMessage("Hi")], { sessionId: "a" });
		assert.deepEqual([answer.stopReason, textOf(answer)], ["stop", "got no tools"]);
		assert.deepEqual([answer.usage.input, answer.usage.output, answer.usage.totalTokens], [210, 20, 130]);
		assert.deepEqual(run.logged("prompt"), [[{ type: "text", text: "User:\nHi" }]], "no note about tools");
		await run.sessions.closeAll();
		assert.equal(fs.existsSync(run.logged("start")[0] ?? ""), false);
	});

	it("gives agy no tools when there is no conversation to call them in", async (t) => {
		const run = fakeAgyRun(t);
		const answer = await run.ask([systemMessage("Be brief.", [READ_TOOL]), userMessage("Hi")]);
		assert.equal(textOf(answer), "got no tools");
	});

	it("estimates the usage agy doesn't give", async (t) => {
		const run = fakeAgyRun(t, "uncounted");
		const { usage } = await run.ask([userMessage("Hi")]);
		// "User", ":" and "Hi"; "got", "no" and "tools".
		assert.deepEqual([usage.input, usage.output, usage.totalTokens], [3, 3, 6]);
	});

	it("doesn't try a startup error again", async (t) => {
		const run = fakeAgyRun(t, "startup-error:1");
		assert.match(textOf(await run.ask([userMessage("Hi")])), /plan model not specified/);
		assert.equal(run.logged("start").length, 1);
	});

	for (const [reason, stopReason, errorMessage] of [
		["max_tokens", "length", undefined],
		["refusal", "error", "Antigravity refused to complete the request."],
		["tired", "error", "Unhandled Antigravity stop reason: tired"],
	] as const) {
		it(`ends as ${stopReason} for agy's ${reason}`, async (t) => {
			const answer = await fakeAgyRun(t, `stop:${reason}`).ask([userMessage("Hi")]);
			assert.deepEqual([answer.stopReason, answer.errorMessage], [stopReason, errorMessage]);
		});
	}

	it("ends as aborted, with nothing left behind", async (t) => {
		const run = fakeAgyRun(t, "hang");
		const abort = new AbortController();
		const running = run.ask([userMessage("Hi")], { signal: abort.signal });
		await eventually(() => run.logged("prompt").length === 1);
		abort.abort();
		assert.equal((await running).stopReason, "aborted");
		assert.equal(fs.existsSync(run.logged("start")[0] ?? ""), false);
	});

	it("fails when there is no CLI", async (t) => {
		const answer = await fakeAgyRun(t).ask([userMessage("Hi")], { env: { PI_ANTIGRAVITY_COMMAND: "/nowhere/agy" } });
		assert.deepEqual([answer.stopReason, answer.errorMessage], ["error", "The Antigravity CLI (agy) was not found."]);
	});
});
