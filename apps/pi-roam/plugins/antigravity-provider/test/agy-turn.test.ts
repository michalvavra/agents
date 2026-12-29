// Conversations with tools over a stand-in `agy`: one process across stream calls, how parked tool calls are resumed,
// when a session starts anew, and what is tried again. Real processes and a real bridge: the rules are about them.

import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { isRetryableAssistantError } from "@earendil-works/pi-roam/v1/worker";
import {
	eventually,
	fakeAgyRun,
	type Messages,
	PIXEL,
	READ_TOOL,
	systemMessage,
	textOf,
	toolCallIds,
	toolResult,
	userMessage,
} from "./agy-test-run.ts";

const start = (text = "Hi"): Messages => [systemMessage("Be brief.", [READ_TOOL]), userMessage(text)];

describe("a conversation's turn", () => {
	it("hands a tool call to Pi Roam, goes on with its result, and counts each call's own usage", async (t) => {
		const run = fakeAgyRun(t);
		const options = { sessionId: "a", reasoning: "high" as const };
		const messages: Messages = [
			systemMessage("Be brief.", [READ_TOOL]),
			userMessage([
				{ type: "text", text: "Look" },
				{ type: "image", data: PIXEL, mimeType: "image/png" },
			]),
		];
		const call = await run.ask(messages, options);
		assert.equal(call.stopReason, "toolUse");
		assert.deepEqual([call.usage.input, call.usage.output, call.usage.totalTokens], [90, 10, 100]);

		messages.push(call, toolResult(call, "banana"));
		const answer = await run.ask(messages, options);
		assert.equal(textOf(answer), "got banana");
		assert.deepEqual([answer.usage.input, answer.usage.output, answer.usage.totalTokens], [120, 10, 130]);

		messages.push(answer, userMessage("Again"), systemMessage("Be kind."));
		const second = await run.ask(messages, options);
		assert.deepEqual([second.usage.input, second.usage.totalTokens], [90, 100], "a new turn counts from zero");

		assert.equal(run.logged("start").length, 1, "one process for the conversation");
		assert.deepEqual(run.logged("option"), [
			["model", "gemini-helium"],
			["thought_level", "high"],
		]);
		const [first, followUp] = run.logged("prompt");
		assert.match(first?.[0]?.text ?? "", /Be brief\.[\s\S]*Look\n\[image\]/);
		assert.equal(first?.[1]?.data, PIXEL);
		const news = followUp?.[0]?.text ?? "";
		assert.match(news, /^System \(replaces the one before\):\nBe brief\.\n\nBe kind\.\n\nUser:\nAgain\n/);
		assert.doesNotMatch(news, /Look/, "only what is new");
	});

	it("takes tool calls that come together as one answer", async (t) => {
		const run = fakeAgyRun(t, "parallel");
		const messages = start();
		const calls = await run.ask(messages, { sessionId: "a" });
		assert.equal(toolCallIds(calls).length, 2);
		messages.push(calls, toolResult(calls, "x", 0), toolResult(calls, "x", 1));
		assert.equal(textOf(await run.ask(messages, { sessionId: "a" })), "got x and x");
	});

	it("shows a call that came after the answer ended with the next one, and runs none twice", async (t) => {
		const run = fakeAgyRun(t, "late");
		const messages = start();
		const first = await run.ask(messages, { sessionId: "a" });
		assert.equal(toolCallIds(first).length, 1);
		run.release();
		await eventually(() => run.sessions.findConversation("a")?.route.parked.length === 2);

		messages.push(first, toolResult(first, "one"));
		const late = await run.ask(messages, { sessionId: "a" });
		assert.equal(late.stopReason, "toolUse");
		assert.equal(toolCallIds(late).length, 1);
		assert.notEqual(toolCallIds(late)[0], toolCallIds(first)[0]);

		messages.push(late, toolResult(late, "two"));
		assert.equal(textOf(await run.ask(messages, { sessionId: "a" })), "got one and two");
		assert.equal(run.logged("start").length, 1);
	});
});

describe("steering", () => {
	it("ends the turn under way for a new message, and sends only that", async (t) => {
		const run = fakeAgyRun(t);
		const messages = start();
		const call = await run.ask(messages, { sessionId: "a" });
		messages.push(call, toolResult(call, "x"), userMessage("Stop, do this"));
		const steered = await run.ask(messages, { sessionId: "a" });
		assert.deepEqual(
			steered.content.map(({ type }) => type),
			["toolCall"],
			"nothing of the old turn",
		);
		assert.equal(run.logged("cancelled").length, 1);
		assert.equal(run.logged("start").length, 1);
		assert.match(run.logged("prompt")[1]?.[0]?.text ?? "", /^Stop, do this\n/);
	});

	it("refuses a late call of the old turn", async (t) => {
		const run = fakeAgyRun(t, "late");
		const messages = start();
		const first = await run.ask(messages, { sessionId: "a" });
		run.release();
		await eventually(() => run.sessions.findConversation("a")?.route.parked.length === 2);
		messages.push(first, toolResult(first, "one"), userMessage("Stop"));
		await run.ask(messages, { sessionId: "a" });
		const late = await eventually(() => run.logged("answer").find(([file]) => file === "b.txt"));
		assert.deepEqual(late, ["b.txt", "The turn was superseded by a new message.", true]);
	});
});

describe("missing tool results", () => {
	it("tells agy which call got none, and goes on with the others", async (t) => {
		const run = fakeAgyRun(t, "parallel");
		const messages = start();
		const calls = await run.ask(messages, { sessionId: "a" });
		messages.push(calls, toolResult(calls, "x", 0));
		const answer = await run.ask(messages, { sessionId: "a" });
		assert.equal(run.logged("start").length, 1);
		assert.deepEqual(
			run
				.logged("answer")
				.map(([, text, isError]) => [text, isError])
				.toSorted(),
			[
				["No tool result arrived for this call.", true],
				["x", false],
			],
		);
		assert.match(textOf(answer), /No tool result arrived for this call\./);
	});

	it("starts anew with the whole transcript when no result came at all", async (t) => {
		const run = fakeAgyRun(t);
		const messages = start("First question");
		messages.push(await run.ask(messages, { sessionId: "a" }));
		assert.equal((await run.ask(messages, { sessionId: "a" })).stopReason, "toolUse");
		const [before, after] = run.logged("start");
		assert.ok(before !== undefined && !fs.existsSync(before), "the old session is gone");
		assert.ok(after !== undefined && after !== before);
		assert.match(run.logged("prompt")[1]?.[0]?.text ?? "", /First question[\s\S]*\[tool call: read/);
	});
});

describe("a session starts anew", () => {
	const answered = async (run: ReturnType<typeof fakeAgyRun>) => {
		const messages = start("First question");
		const call = await run.ask(messages, { sessionId: "a" });
		messages.push(call, toolResult(call, "x"));
		messages.push(await run.ask(messages, { sessionId: "a" }));
		return messages;
	};

	it("when the tools change: agy reads them once", async (t) => {
		const run = fakeAgyRun(t);
		const messages = await answered(run);
		messages.push(userMessage("Two"), systemMessage("", [{ ...READ_TOOL, name: "write" }]));
		await run.ask(messages, { sessionId: "a" });
		assert.equal(run.logged("start").length, 2);
	});

	it("when the transcript was rewound", async (t) => {
		const run = fakeAgyRun(t);
		const [system] = await answered(run);
		assert.ok(system !== undefined);
		await run.ask([system, userMessage("Another")], { sessionId: "a" });
		assert.equal(run.logged("start").length, 2);
		assert.doesNotMatch(run.logged("prompt")[1]?.[0]?.text ?? "", /First question/);
	});

	it("when another model answered in between", async (t) => {
		const run = fakeAgyRun(t);
		const messages = await answered(run);
		const last = messages.at(-1);
		assert.ok(last?.role === "assistant");
		messages.push(userMessage("Two"), { ...last, provider: "other" }, userMessage("Three"));
		await run.ask(messages, { sessionId: "a" });
		assert.equal(run.logged("start").length, 2);
	});
});

describe("a startup error of agy's", () => {
	it("is tried again in a new process, and nothing of it is shown", async (t) => {
		const run = fakeAgyRun(t, "startup-error:2");
		const answer = await run.ask(start(), { sessionId: "a" });
		assert.deepEqual([answer.stopReason, answer.content], ["stop", [{ type: "text", text: "got no tools" }]]);
		assert.equal(run.logged("start").length, 3);
	});

	it("fails after two more tries, and leaves no process", async (t) => {
		const run = fakeAgyRun(t, "startup-error:9");
		const answer = await run.ask(start(), { sessionId: "a" });
		assert.deepEqual(
			[answer.stopReason, answer.errorMessage],
			["error", "Antigravity could not load its model catalog."],
		);
		const homes = run.logged("start");
		assert.deepEqual([homes.length, homes.filter((home) => fs.existsSync(home))], [3, []]);
	});
});

describe("a turn without an answer", () => {
	it("is told to go on, in the same session", async (t) => {
		const run = fakeAgyRun(t, "empty:2");
		const answer = await run.ask(start(), { sessionId: "a" });
		assert.deepEqual([answer.stopReason, textOf(answer)], ["stop", "got no tools"]);
		assert.equal(run.logged("start").length, 1);
		const [, ...nudges] = run.logged("prompt").map(([block]) => block?.text ?? "");
		assert.equal(nudges.length, 2);
		for (const nudge of nudges) assert.match(nudge, /^Your previous turn ended without a reply\./);
	});

	it("fails after two nudges", async (t) => {
		const run = fakeAgyRun(t, "empty:9");
		const answer = await run.ask(start(), { sessionId: "a" });
		assert.deepEqual(
			[answer.stopReason, answer.errorMessage],
			["error", "Antigravity ended the turn without an answer. Send the message again."],
		);
		assert.equal(run.logged("prompt").length, 3);
	});

	it("is told which tools to use when one of agy's own was refused", async (t) => {
		const run = fakeAgyRun(t, "refused");
		const answer = await run.ask(start(), { sessionId: "a" });
		assert.deepEqual([answer.stopReason, textOf(answer)], ["stop", "got no tools"]);
		assert.deepEqual(run.logged("permission"), [{ outcome: "selected", optionId: "no" }]);
		assert.match(run.logged("prompt")[1]?.[0]?.text ?? "", /^Your previous turn ended because it used a native tool/);
	});
});

describe("a conversation's end", () => {
	it("ends as aborted, with nothing left behind", async (t) => {
		const run = fakeAgyRun(t, "hang");
		const abort = new AbortController();
		const running = run.ask(start(), { sessionId: "a", signal: abort.signal });
		await eventually(() => run.logged("prompt").length === 1);
		const [home] = run.logged("start");
		assert.ok(home !== undefined && fs.existsSync(home));
		abort.abort();
		assert.equal((await running).stopReason, "aborted");
		assert.equal(fs.existsSync(home), false);
		assert.equal(run.sessions.findConversation("a"), undefined);
	});

	it("ends as aborted while agy still starts", async (t) => {
		const run = fakeAgyRun(t, "start-hang");
		const abort = new AbortController();
		const running = run.ask(start(), { sessionId: "a", signal: abort.signal });
		const [home] = await eventually(() => run.logged("start").length === 1 && run.logged("start"));
		abort.abort();
		assert.equal((await running).stopReason, "aborted");
		assert.equal(fs.existsSync(home ?? ""), false);
	});

	it("ends as aborted without starting agy when it already was", async (t) => {
		const run = fakeAgyRun(t);
		const answer = await run.ask(start(), { sessionId: "a", signal: AbortSignal.abort() });
		assert.deepEqual([answer.stopReason, run.logged("start")], ["aborted", []]);
	});

	it("fails with agy's last words, redacted, when agy dies", async (t) => {
		const run = fakeAgyRun(t, "crash");
		const answer = await run.ask(start(), { sessionId: "a" });
		assert.equal(answer.stopReason, "error");
		assert.equal(answer.errorMessage, "ACP exited (code=1, signal=null): Bearer <redacted> panic");
		assert.equal(fs.existsSync(run.logged("start")[0] ?? ""), false);
	});

	it("closes a conversation nobody goes on with", async (t) => {
		const run = fakeAgyRun(t, "", { parkedTimeoutMs: 1 });
		assert.equal((await run.ask(start(), { sessionId: "a" })).stopReason, "toolUse");
		const home = run.logged("start")[0] ?? "";
		await eventually(() => !fs.existsSync(home));
		assert.equal(run.sessions.findConversation("a"), undefined);
	});

	it("fails in words Pi asks again for when the transport closes under an answer", async (t) => {
		const run = fakeAgyRun(t, "hang");
		const answers = [run.ask(start(), { sessionId: "a" }), run.ask([userMessage("Hi")])];
		await eventually(() => run.logged("prompt").length === 2);
		await run.sessions.close();
		for (const answer of await Promise.all(answers)) {
			assert.equal(answer.stopReason, "error");
			assert.ok(isRetryableAssistantError(answer), answer.errorMessage);
		}
	});

	it("goes with the transport, which then starts no other", async (t) => {
		const run = fakeAgyRun(t);
		await run.ask(start(), { sessionId: "a" });
		const home = run.logged("start")[0] ?? "";
		assert.ok(fs.existsSync(home));
		await run.sessions.close();
		assert.equal(fs.existsSync(home), false);
		for (const late of [await run.ask(start(), { sessionId: "b" }), await run.ask([userMessage("Hi")])]) {
			assert.ok(isRetryableAssistantError(late), late.errorMessage);
		}
		assert.equal(run.logged("start").length, 1);
	});
});
