import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Api, AssistantMessage, Model, TranscriptContext } from "@earendil-works/pi-roam/v1/worker";
import type { AcpStreamOptions } from "../antigravity/adapter.ts";
import { agyAdapter, agyPermission } from "../antigravity/agy-adapter.ts";
import { makeAgyHome } from "../antigravity/agy-home.ts";
import { agyModelDefinition } from "../antigravity/agy-models.ts";
import { closeAllSessions } from "../antigravity/bridged-stream.ts";
import { createAcpProvider } from "../antigravity/stream.ts";

const fake = fileURLToPath(new URL("fake-agy.mjs", import.meta.url));
const provider = createAcpProvider(agyAdapter);
const stream = (model: Model<Api>, context: { messages: Messages }, options: AcpStreamOptions) =>
	provider.stream(model, context as TranscriptContext, options);
const model = agyModelDefinition({ id: "gemini-helium", name: "Gemini Helium", levels: ["low", "high"] });
const read = {
	name: "read",
	description: "Read a file",
	parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
};
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

type Messages = TranscriptContext["messages"];
let clock = 1;
const say = (message: object) => ({ timestamp: clock++, ...message }) as Messages[number];
const user = (text: string) => say({ role: "user", content: text });
const withTools = (tools: object[]) => say({ role: "system", content: "Be brief.", toolsAdded: tools });
const result = (call: AssistantMessage, text: string) => {
	const block = call.content.find((item) => item.type === "toolCall");
	assert.ok(block?.type === "toolCall", JSON.stringify(call));
	return say({
		role: "toolResult",
		toolCallId: block.id,
		toolName: block.name,
		content: [{ type: "text", text }],
		isError: false,
	});
};
const textOf = (message: AssistantMessage) =>
	message.content.map((item) => (item.type === "text" ? item.text : "")).join("");

function fakeRun(mode = "") {
	const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fake-agy-")), "log");
	const env = { PI_ANTIGRAVITY_COMMAND: fake, FAKE_AGY_LOG: log, FAKE_AGY: mode };
	const entries = () =>
		fs.existsSync(log)
			? fs
					.readFileSync(log, "utf8")
					.trim()
					.split("\n")
					.map((line) => JSON.parse(line))
			: [];
	return { env, entries };
}

afterEach(closeAllSessions);

test("hands a tool call to Pi Roam, goes on with its result, and counts each call's own usage", async () => {
	const { env, entries } = fakeRun();
	const options = { env, sessionId: "a", reasoning: "high" as const };
	const messages: Messages = [
		withTools([read]),
		say({
			role: "user",
			content: [
				{ type: "text", text: "Look" },
				{ type: "image", data: PIXEL, mimeType: "image/png" },
			],
		}),
	];
	const call = await stream(model, { messages }, options).result();
	assert.equal(call.stopReason, "toolUse");
	assert.deepEqual([call.usage.input, call.usage.output, call.usage.totalTokens], [90, 10, 100]);

	messages.push(call, result(call, "banana"));
	const answer = await stream(model, { messages }, options).result();
	assert.equal(textOf(answer), "got banana");
	assert.deepEqual([answer.usage.input, answer.usage.output, answer.usage.totalTokens], [120, 10, 130]);

	messages.push(answer, user("Again"), say({ role: "system", content: "Be kind." }));
	const second = await stream(model, { messages }, options).result();
	assert.deepEqual([second.usage.input, second.usage.totalTokens], [90, 100], "a new turn counts from zero");

	const log = entries();
	assert.equal(log.filter((entry) => entry.start).length, 1, "one process for the conversation");
	assert.deepEqual(
		log.filter((entry) => entry.option).map((entry) => entry.option),
		[
			["model", "gemini-helium"],
			["thought_level", "high"],
		],
	);
	const [first, followUp] = log.filter((entry) => entry.prompt).map((entry) => entry.prompt);
	assert.match(first[0].text, /Be brief\.[\s\S]*Look\n\[image\]/);
	assert.equal(first[1].data, PIXEL);
	assert.match(followUp[0].text, /^System \(replaces the one before\):\nBe brief\.\n\nBe kind\.\n\nUser:\nAgain\n/);
	assert.doesNotMatch(followUp[0].text, /Look/, "only what is new");

	const home = log[0].start;
	assert.ok(fs.existsSync(home));
	await closeAllSessions();
	assert.ok(!fs.existsSync(home), "its private folder goes with it");
});

test("starts anew when the tools change", async () => {
	const { env, entries } = fakeRun();
	const messages: Messages = [withTools([read]), user("One")];
	const call = await stream(model, { messages }, { env, sessionId: "b" }).result();
	messages.push(call, result(call, "x"));
	messages.push(await stream(model, { messages }, { env, sessionId: "b" }).result(), user("Two"));
	messages.push(say({ role: "system", content: "", toolsAdded: [{ ...read, name: "write" }] }));
	await stream(model, { messages }, { env, sessionId: "b" }).result();
	assert.equal(entries().filter((entry) => entry.start).length, 2);
});

test("ends as aborted, with nothing left behind", async () => {
	const { env, entries } = fakeRun("hang");
	const abort = new AbortController();
	const messages: Messages = [withTools([read]), user("Hi")];
	const running = stream(model, { messages }, { env, sessionId: "c", signal: abort.signal }).result();
	while (!entries().some((entry) => entry.prompt)) await new Promise((resolve) => setTimeout(resolve, 20));
	abort.abort();
	assert.equal((await running).stopReason, "aborted");
	await closeAllSessions();
	const home = entries()[0].start;
	for (let i = 0; i < 100 && fs.existsSync(home); i++) await new Promise((resolve) => setTimeout(resolve, 50));
	assert.ok(!fs.existsSync(home));
});

test("answers without tools", async () => {
	const { env } = fakeRun();
	const answer = await stream(model, { messages: [user("Hi")] }, { env }).result();
	assert.equal(textOf(answer), "got no tools");
});

test("allows Pi Roam's tools and agy's own data, nothing else", () => {
	const home = makeAgyHome();
	const options = [
		{ optionId: "allow", kind: "allow_once" },
		{ optionId: "deny", kind: "reject_once" },
	];
	const ask = (name: string, args: object) => {
		const { outcome } = agyPermission({ toolCall: { name, args }, options }, home);
		return outcome.outcome === "selected" ? outcome.optionId : "cancelled";
	};
	assert.equal(ask("mcp_pi_roam_read", {}), "allow");
	assert.equal(ask("call_mcp_tool", { ServerName: "pi_roam" }), "allow");
	assert.equal(ask("call_mcp_tool", { ServerName: "betterstack" }), "deny");
	assert.equal(ask("run_command", { CommandLine: "echo pi_roam" }), "deny");
	assert.equal(ask("read_file", { Path: path.join(home.data, "brain/output.txt") }), "allow");
	assert.equal(ask("read_file", { Path: path.join(home.data, "../../secret") }), "deny");
	assert.equal(ask("read_file", { Path: "/etc/hosts" }), "deny");
	home.remove();
});

for (const id of ["gemini-helium", "claude-sonnet-5-5", "gemini-pro-orchestrator"]) {
	test(`live: ${id} uses Pi Roam's tool`, { skip: process.env.AGY_LIVE !== "1" }, async () => {
		const live = agyModelDefinition({ id, name: id, levels: [] });
		const options = { sessionId: `live-${id}` };
		const messages: Messages = [
			withTools([read]),
			user("Read notes.txt with your tool. Reply with only the word on its line 6000."),
		];
		// Long enough that agy saves it to a file of its own and has the model read on there.
		const lines = Array.from({ length: 12_000 }, (_, i) => (i === 5999 ? "papaya" : "filler text here")).join("\n");
		let answer = await stream(live, { messages }, options).result();
		let calls = 0;
		while (answer.stopReason === "toolUse" && calls++ < 5) {
			messages.push(answer, result(answer, lines));
			answer = await stream(live, { messages }, options).result();
		}
		console.log(
			id,
			calls,
			answer.stopReason,
			answer.errorMessage ?? "",
			textOf(answer),
			JSON.stringify(answer.usage),
		);
		assert.ok(calls > 0);
		assert.match(textOf(answer), /papaya/i);

		messages.push(
			answer,
			say({
				role: "user",
				content: [
					{ type: "text", text: "No tools now. What single colour is this image? One word." },
					{ type: "image", data: PIXEL, mimeType: "image/png" },
				],
			}),
		);
		const seen = await stream(live, { messages }, options).result();
		console.log(id, "image:", textOf(seen), seen.errorMessage ?? "", seen.usage.totalTokens);
		assert.equal(seen.stopReason, "stop");
	});
}
