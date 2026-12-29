#!/usr/bin/env node
// Stands in for the Claude Code CLI in every test: `auth status`, `--version`, the model catalog probe, and turns over
// stream-json. It fails, as a crash the test sees, when it is started in a way the real one must not be. FAKE_*
// variables choose what it does:
//   FAKE_STATUS         what `auth status` prints; a signed-in subscription by default
//   FAKE_STATUS_ERROR   `auth status` prints this to stderr and exits with 3 instead
//   FAKE_DISCOVERY      "fail": the catalog probe exits with 1; "silent": it never answers
//   FAKE_GATE           the probe makes `<file>.waiting`, then answers once `<file>` exists
//   FAKE_ENV_LOG        where the probe writes its environment
//   FAKE_TURN           "reply" (default), "upstream" (asks through the relay, twice), "nativeError", "inventory" (calls
//                       the first tool the inert MCP server lists), "unknownTool", "exit"
//   FAKE_RATE_LIMIT     the `rate_limit_info` a turn reports
//   FAKE_STALE_RESULT   a stray result after a turn: "foreign" (names another message) or "bare" (names none)
//   FAKE_PROCESS_LOG    gets a line per started turn process
//   FAKE_EXPECTED_CWD, FAKE_EXPECTED_PROMPT   what a turn process must have

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, watch, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline";

const { env } = process;
const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const print = (event) => console.log(JSON.stringify(event));
const USAGE = { input_tokens: 3, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

assert(!("ANTHROPIC_API_KEY" in env), "API key leaked to Claude child");

if (args[0] === "--version") {
	console.log("2.1.358 (Claude Code)");
} else if (args[0] === "auth" && args[1] === "status") {
	if (env.FAKE_STATUS_ERROR) {
		console.error(env.FAKE_STATUS_ERROR);
		process.exit(3);
	}
	console.log(env.FAKE_STATUS ?? JSON.stringify({ loggedIn: true, subscriptionType: "max" }));
} else {
	assert.equal(env.CLAUDE_CODE_ENTRYPOINT, "pi-agent");
	assert.equal(env.CLAUDE_CODE_DISABLE_FILE_MENTIONS, "1");
	assert.equal(option("--setting-sources"), "");
	assert.equal(option("--tools"), "");
	assert(args.includes("--no-session-persistence"));
	await (args.includes("--system-prompt-file") ? answerTurns() : answerDiscovery());
}

/** Waits until file `path` exists. */
async function fileMade(path) {
	const watcher = watch(dirname(path));
	try {
		while (!existsSync(path)) await new Promise((resolve) => watcher.once("change", resolve));
	} finally {
		watcher.close();
	}
}

async function answerDiscovery() {
	if (env.FAKE_ENV_LOG) writeFileSync(env.FAKE_ENV_LOG, JSON.stringify(env));
	if (env.FAKE_DISCOVERY === "fail") {
		console.error("network down");
		process.exit(1);
	}
	let initialized = false;
	for await (const line of createInterface({ input: process.stdin })) {
		const frame = JSON.parse(line);
		if (frame.type !== "control_request") {
			assert(initialized);
			assert.equal(frame.shouldQuery, false);
			continue;
		}
		assert.equal(frame.request.subtype, "initialize");
		initialized = true;
		if (env.FAKE_GATE) {
			const made = fileMade(env.FAKE_GATE);
			writeFileSync(`${env.FAKE_GATE}.waiting`, "");
			await made;
		}
		if (env.FAKE_DISCOVERY === "silent") await new Promise((resolve) => setTimeout(resolve, 60_000));
		// The real one serves its newest models only with its feature flags on.
		const flagsOff =
			env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC ||
			env.DISABLE_TELEMETRY ||
			env.DISABLE_GROWTHBOOK ||
			env.DO_NOT_TRACK === "1";
		const row = (value, resolvedModel) => ({ value, resolvedModel, displayName: value, description: "Test model" });
		const models = [
			row("default", "claude-opus-5-5[1m]"),
			row("sonnet", "claude-sonnet-5"),
			...(flagsOff ? [] : [row("claude-mythos-5-1", "claude-mythos-5-1")]),
			{ value: "malformed" },
		];
		const response = { subtype: "success", request_id: frame.request_id, response: { models } };
		console.log("a launcher's own words");
		print({ type: "control_response", response });
	}
}

/** The first tool the inert MCP server lists, as Claude Code names it; the request must declare it too. */
function inventoryToolName() {
	const { pi } = JSON.parse(option("--mcp-config")).mcpServers;
	const listing = execFileSync(pi.command, pi.args, {
		input: `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`,
		encoding: "utf8",
		env: { ...env, ...pi.env },
	});
	const name = `mcp__pi__${JSON.parse(listing).result.tools[0].name}`;
	const settings = JSON.parse(readFileSync(option("--settings"), "utf8"));
	const declared = JSON.parse(settings.env.CLAUDE_CODE_EXTRA_BODY).tools;
	assert(
		declared.some((tool) => tool.name === name),
		`the request doesn't declare ${name}`,
	);
	return name;
}

/** Prints an answer of one block as a stream, then whole. */
function printAnswer(id, block, delta, stopReason) {
	const start = { ...block, ...(block.type === "text" ? { text: "" } : { input: {} }) };
	const message = { id, model: "claude-opus-5-6", role: "assistant" };
	const events = [
		{ type: "message_start", message: { ...message, content: [], usage: USAGE } },
		{ type: "content_block_start", index: 0, content_block: start },
		{ type: "content_block_delta", index: 0, delta },
		{ type: "content_block_stop", index: 0 },
		{ type: "message_delta", delta: { stop_reason: stopReason }, usage: USAGE },
		{ type: "message_stop" },
	];
	for (const event of events) print({ type: "stream_event", event });
	print({ type: "assistant", message: { ...message, content: [block], stop_reason: stopReason, usage: USAGE } });
}

function printToolCall(id, name, input) {
	const delta = { type: "input_json_delta", partial_json: JSON.stringify(input) };
	printAnswer(id, { type: "tool_use", id: "tool_fake", name, input }, delta, "tool_use");
}

/** Asks Anthropic through the relay, then once more, as the real one does after an error or a tool call. */
async function askUpstream(frames) {
	const messages = frames.map(({ message: { role, content } }) => ({ role, content }));
	for (let attempt = 0; attempt < 2; attempt += 1) {
		try {
			const request = { method: "POST", body: JSON.stringify({ messages }) };
			await (await fetch(`${env.ANTHROPIC_BASE_URL}/v1/messages`, request)).text();
		} catch {
			// The relay dropped the connection: the test's upstream did.
		}
	}
}

async function answerTurns() {
	for (const name of ["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "DISABLE_TELEMETRY", "DISABLE_ERROR_REPORTING"]) {
		assert.equal(env[name], "1", name);
	}
	if (env.FAKE_EXPECTED_CWD) assert.equal(process.cwd(), env.FAKE_EXPECTED_CWD);
	if (env.FAKE_EXPECTED_PROMPT) {
		assert.equal(readFileSync(option("--system-prompt-file"), "utf8"), env.FAKE_EXPECTED_PROMPT);
	}
	if (env.FAKE_PROCESS_LOG) appendFileSync(env.FAKE_PROCESS_LOG, `${process.pid}\n`);
	const frames = [];
	let turns = 0;
	for await (const line of createInterface({ input: process.stdin })) {
		const frame = JSON.parse(line);
		frames.push(frame);
		const end = (result) => print({ type: "result", usage: USAGE, user_message_uuids: [frame.uuid], ...result });
		if (frame.shouldQuery === false) end({ num_turns: 0 });
		if (frame.type !== "user" || frame.shouldQuery === false) continue;
		turns += 1;
		const id = turns === 1 ? "m_fake" : `m_fake_${turns}`;
		if (env.FAKE_RATE_LIMIT) print({ type: "rate_limit_event", rate_limit_info: JSON.parse(env.FAKE_RATE_LIMIT) });
		const asksForTool = frame.message.content.some((block) => block.text === "call-tool");
		const mode = asksForTool ? "echo" : env.FAKE_TURN;
		switch (mode) {
			case "exit":
				console.error("out of memory");
				process.exit(9);
				break;
			case "upstream":
				await askUpstream(frames);
				end({ subtype: "error_during_execution", is_error: true });
				break;
			case "nativeError": {
				const content = [{ type: "text", text: "Usage limit" }];
				print({ type: "assistant", error: "rate_limit", message: { id, role: "assistant", content } });
				end({ subtype: "success", is_error: true });
				break;
			}
			case "echo":
				printToolCall(id, "mcp__pi__echo", { value: "test" });
				end({ subtype: "error_max_turns", is_error: true });
				break;
			case "inventory":
			case "unknownTool":
				printToolCall(id, mode === "inventory" ? inventoryToolName() : "mcp__pi__aggregate_rum_events", {
					query: "*",
				});
				end({ subtype: "error_max_turns", is_error: true });
				break;
			default: {
				const text = turns === 1 ? "ok" : `ok${turns}`;
				printAnswer(id, { type: "text", text }, { type: "text_delta", text }, "end_turn");
				end({ subtype: "success", is_error: false });
			}
		}
		// What no turn waits for stays in the output until the next one reads it.
		const stray = { type: "result", subtype: "error_during_execution", is_error: true, num_turns: 0 };
		if (env.FAKE_STALE_RESULT === "foreign") print({ ...stray, user_message_uuids: ["other"] });
		if (env.FAKE_STALE_RESULT === "bare") print(stray);
	}
}
