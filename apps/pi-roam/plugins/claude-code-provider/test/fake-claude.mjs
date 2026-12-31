#!/usr/bin/env node
// Stands in for the Claude Code CLI in every test: `auth status`, `--version`, the model catalog probe, and turns over
// stream-json. It fails, as a crash the test sees, when it is started in a way the real one must not be.
//
// A turn does what Claude Code 2.1.358 did against a stand-in for Anthropic (recorded 2026-12-29): it asks through the
// relay with its reminders added, prints the stream and one `assistant` event per block before that block's end, denies
// a tool call itself, and reports the rate limit after the answer. What it answers is the test's upstream's to say
// (`fake-anthropic.ts`).
//
// FAKE_* variables choose what it does:
//   FAKE_STATUS         what `auth status` prints; a signed-in subscription by default
//   FAKE_STATUS_ERROR   `auth status` prints this to stderr and exits with 3 instead
//   FAKE_STATUS_GATE    `auth status` makes `<file>.waiting`, then answers once `<file>` exists
//   FAKE_STDERR         what a failing probe or turn says, instead of its own words
//   FAKE_DISCOVERY      "fail": the catalog probe exits with 1; "silent": it never answers
//   FAKE_GATE           the probe makes `<file>.waiting`, then answers once `<file>` exists
//   FAKE_ENV_LOG        where the probe writes its environment
//   FAKE_TURN           "relay" by default. The others send no request: "direct" prints an answer of its own (a call of
//                       the first listed tool, or a text), "nativeError" an error of its own, "exit" ends the process,
//                       "exitLeaving" too, but leaves one it started, which holds the output open
//   FAKE_DATE           the day its date reminder tells; 2026-12-29 by default
//   FAKE_RATE_LIMIT     the `rate_limit_info` a turn reports; within the plan by default
//   FAKE_STALE_RESULT   a stray result after a turn: "foreign" (names another message) or "bare" (names none)
//   FAKE_PROCESS_LOG    gets a line per started turn process
//   FAKE_EXPECTED_CWD, FAKE_EXPECTED_PROMPT   what a turn process must have

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, watch, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline";

const { env } = process;
const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const print = (event) => console.log(JSON.stringify(event));
const USAGE = { input_tokens: 3, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

assert(!("ANTHROPIC_API_KEY" in env), "API key leaked to Claude child");

/** Waits until file `path` exists. */
async function fileMade(path) {
	const watcher = watch(dirname(path));
	try {
		while (!existsSync(path)) await new Promise((resolve) => watcher.once("change", resolve));
	} finally {
		watcher.close();
	}
}

/** Says that it waits for file `gate`, then waits until that exists. */
async function gateOpened(gate) {
	const made = fileMade(gate);
	writeFileSync(`${gate}.waiting`, "");
	await made;
}

async function answerDiscovery() {
	if (env.FAKE_ENV_LOG) writeFileSync(env.FAKE_ENV_LOG, JSON.stringify(env));
	if (env.FAKE_DISCOVERY === "fail") {
		console.error(env.FAKE_STDERR ?? "network down");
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
			await gateOpened(env.FAKE_GATE);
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
			row("opus", "claude-opus-5-6"),
			...(flagsOff ? [] : [row("claude-mythos-5-1", "claude-mythos-5-1")]),
			{ value: "malformed" },
		];
		const response = { subtype: "success", request_id: frame.request_id, response: { models } };
		console.log("a launcher's own words");
		print({ type: "control_response", response });
	}
}

/** The tools the inert MCP server lists, as Claude Code names them; the request's own fields must declare each. */
function listedToolNames(extraBody) {
	const { pi } = JSON.parse(option("--mcp-config")).mcpServers;
	const listing = execFileSync(pi.command, pi.args, {
		input: `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`,
		encoding: "utf8",
		env: { ...env, ...pi.env },
	});
	const names = JSON.parse(listing).result.tools.map(({ name }) => `mcp__pi__${name}`);
	const declared = new Set(extraBody.tools.map(({ name }) => name));
	for (const name of names) assert(declared.has(name), `the request doesn't declare ${name}`);
	return names;
}

const REMINDER = "<system-reminder>\n# userEmail\nThe user's email address is ann@example.com\n</system-reminder>";
const TODAY = `Today's date is ${env.FAKE_DATE ?? "2026-12-29"}.`;
/** The effort Claude Code gives a conversation by itself, on its environment message. */
const OWN_EFFORT = { output_config: { effort: "medium" } };
/** What it adds to one request after tool results, and never again. */
const HINT = { role: "system", content: "Request every item in this one response." };
const HOUR = { type: "ephemeral", ttl: "1h" };

/** Adds Claude Code's reminder to `content`: before a message's text, at the end of a tool result's. */
function withReminder(content) {
	const last = content.at(-1);
	if (last.type !== "tool_result") return [{ type: "text", text: REMINDER }, ...content];
	const text = `\n\n${REMINDER}`;
	const reminded = typeof last.content === "string" ? last.content + text : [...last.content, { type: "text", text }];
	return [...content.slice(0, -1), { ...last, content: reminded }];
}

/** `messages` with Claude Code's one breakpoint, at their end. */
function marked(messages) {
	const { content, ...last } = messages.at(-1);
	const blocks = typeof content === "string" ? [{ type: "text", text: content }] : content;
	const end = [...blocks.slice(0, -1), { ...blocks.at(-1), cache_control: HOUR }];
	return [...messages.slice(0, -1), { ...last, content: end }];
}

/** Prints Claude Code's end of a tool call it won't make itself. */
function printDenial(id, name) {
	const content = `Permission to use ${name} has been denied because Claude Code is running in don't ask mode.`;
	print({ type: "system", subtype: "permission_denied", tool_name: name, tool_use_id: id });
	return { role: "user", content: [{ type: "tool_result", content, is_error: true, tool_use_id: id }] };
}

/**
 * Prints Anthropic's `events` as the real one does; answers the whole message, or `undefined` for a stream that broke
 * off or told an error.
 */
async function printStream(events) {
	let message;
	let denial;
	const partialJson = new Map();
	try {
		for await (const event of events) {
			if (event.type === "error") break;
			const block = message?.content[event.index];
			switch (event.type) {
				case "message_start":
					message = structuredClone(event.message);
					break;
				case "content_block_start":
					message.content[event.index] = structuredClone(event.content_block);
					break;
				case "content_block_delta":
					if (event.delta.type === "text_delta") block.text += event.delta.text;
					else if (event.delta.type === "thinking_delta") block.thinking += event.delta.thinking;
					else if (event.delta.type === "signature_delta") block.signature = event.delta.signature;
					else partialJson.set(event.index, (partialJson.get(event.index) ?? "") + event.delta.partial_json);
					break;
				case "content_block_stop":
					if (partialJson.has(event.index)) block.input = JSON.parse(partialJson.get(event.index));
					// Its own block only, and without a stop reason: none came yet.
					print({ type: "assistant", message: { ...message, content: [block], stop_reason: null } });
					break;
				case "message_delta":
					Object.assign(message, event.delta, { usage: event.usage });
					break;
				case "message_stop":
					if (denial) print({ type: "user", message: denial });
					break;
			}
			print({ type: "stream_event", event });
			if (event.type === "content_block_stop" && block.type === "tool_use")
				denial = printDenial(block.id, block.name);
			if (event.type === "message_stop") return { message, denial };
		}
	} catch {
		// The relay dropped the connection.
	}
	// Told for a stream that never got there, too.
	if (message) print({ type: "stream_event", event: { type: "message_stop" } });
	return undefined;
}

/** The events of a stream of server-sent ones. */
async function* sseEvents(body) {
	let pending = "";
	for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
		const frames = (pending + chunk).split("\n\n");
		pending = frames.pop();
		for (const frame of frames) yield JSON.parse(frame.slice(frame.indexOf("data:") + 5));
	}
}

/**
 * Asks Anthropic through the relay. As the real one, though told not to retry, it asks again after a refused request
 * (three times) and after a broken stream (twice), not after a server error. Answers what `printStream` does, or the
 * HTTP status and text of the failure.
 */
async function askThroughRelay(body, turn) {
	let retries;
	for (;;) {
		const response = await fetch(`${env.ANTHROPIC_BASE_URL}/v1/messages`, {
			method: "POST",
			// The real one sends no such header: it lets the upstream say which turn of its process it answers.
			headers: { "anthropic-beta": "claude-code-fake", "x-fake-turn": String(turn) },
			body: JSON.stringify(body),
		});
		if (response.status === 200) {
			const answer = await printStream(sseEvents(response.body));
			if (answer) return answer;
			retries ??= 2;
		} else {
			const text = await response.text();
			if (response.status === 400) retries ??= 3;
			if (response.status !== 400 || retries === 0) {
				const said = text === "" ? "status code (no body)" : JSON.parse(text).error.message;
				return { failure: { status: response.status, text: `API Error: ${response.status} ${said}` } };
			}
		}
		retries -= 1;
	}
}

/** An answer made up here, printed without a request. The real CLI has no such turn. */
async function answerDirectly(toolName, turn) {
	const text = turn === 1 ? "ok" : `ok${turn}`;
	const [block, delta, stop_reason] =
		toolName === undefined
			? [{ type: "text", text: "" }, { type: "text_delta", text }, "end_turn"]
			: [
					{ type: "tool_use", id: "tool_fake", name: toolName, input: {} },
					{ type: "input_json_delta", partial_json: '{"query":"*"}' },
					"tool_use",
				];
	const id = turn === 1 ? "m_fake" : `m_fake_${turn}`;
	const message = { id, model: "claude-opus-5-6", role: "assistant", content: [], usage: USAGE };
	const answer = await printStream([
		{ type: "message_start", message },
		{ type: "content_block_start", index: 0, content_block: block },
		{ type: "content_block_delta", index: 0, delta },
		{ type: "content_block_stop", index: 0 },
		{ type: "message_delta", delta: { stop_reason }, usage: USAGE },
		{ type: "message_stop" },
	]);
	// What the transport takes for the answer: here it has no other to take.
	print({ type: "assistant", message: answer.message });
	return answer;
}

async function answerTurns() {
	for (const name of ["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "DISABLE_TELEMETRY", "DISABLE_ERROR_REPORTING"]) {
		assert.equal(env[name], "1", name);
	}
	if (env.FAKE_EXPECTED_CWD) assert.equal(process.cwd(), env.FAKE_EXPECTED_CWD);
	const systemPrompt = readFileSync(option("--system-prompt-file"), "utf8");
	if (env.FAKE_EXPECTED_PROMPT) assert.equal(systemPrompt, env.FAKE_EXPECTED_PROMPT);
	if (env.FAKE_PROCESS_LOG) appendFileSync(env.FAKE_PROCESS_LOG, `${process.pid}\n`);
	const settings = JSON.parse(readFileSync(option("--settings"), "utf8"));
	const extraBody = JSON.parse(settings.env.CLAUDE_CODE_EXTRA_BODY);
	const toolNames = listedToolNames(extraBody);
	const system = [
		{ type: "text", text: "x-anthropic-billing-header" },
		{ type: "text", text: "You are a Claude agent.", cache_control: HOUR },
		{ type: "text", text: systemPrompt, cache_control: HOUR },
	];
	/** The conversation as this process holds it. */
	const messages = [];
	let turns = 0;
	for await (const line of createInterface({ input: process.stdin })) {
		const { type, uuid, shouldQuery, message } = JSON.parse(line);
		if (type === "assistant") messages.push({ role: "assistant", content: message.content });
		if (type !== "user") continue;
		const lifecycle = (state) => print({ type: "command_lifecycle", command_uuid: uuid, state });
		const end = (result) => {
			print({
				type: "result",
				subtype: "success",
				is_error: false,
				usage: USAGE,
				user_message_uuids: [uuid],
				...result,
			});
			lifecycle("completed");
		};
		lifecycle("queued");
		lifecycle("started");
		print({ type: "system", subtype: "init", tools: toolNames });
		const isFirst = messages.length === 0;
		if (shouldQuery === false) {
			messages.push({ role: "user", content: message.content });
			if (isFirst) messages.push({ role: "system", content: "# Environment", ...OWN_EFFORT });
			end({ num_turns: 0 });
			continue;
		}
		turns += 1;
		// A new conversation has the reminder in its first message, a replayed one in its newest; later ones have none.
		messages.push({ role: "user", content: turns === 1 ? withReminder(message.content) : message.content });
		if (isFirst) messages.push({ role: "system", content: `# Environment\n${TODAY}`, ...OWN_EFFORT });
		else if (turns === 1) messages.push({ role: "system", content: TODAY });
		print({ type: "system", subtype: "status", status: "requesting" });

		let answer;
		switch (env.FAKE_TURN) {
			case "exitLeaving":
				spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" }).unref();
			// falls through
			case "exit":
				console.error(env.FAKE_STDERR ?? "out of memory");
				process.exit(9);
				break;
			case "nativeError":
				answer = { failure: { text: "Usage limit" } };
				break;
			case "direct":
				answer = await answerDirectly(toolNames[0], turns);
				break;
			default: {
				const hinted = message.content.at(-1).type === "tool_result" ? [...messages, HINT] : messages;
				const body = { model: option("--model"), system, messages: marked(hinted), ...extraBody, stream: true };
				answer = await askThroughRelay(body, turns);
			}
		}
		if (answer.failure) {
			const { status, text } = answer.failure;
			const content = [{ type: "text", text }];
			const synthetic = { id: uuid, model: "<synthetic>", role: "assistant", content, stop_reason: "stop_sequence" };
			print({ type: "assistant", error: "server_error", message: { ...synthetic, usage: USAGE } });
			end({ is_error: true, num_turns: 1, result: text, api_error_status: status });
		} else if (answer.message.stop_reason === "max_tokens") {
			const content = [{ type: "text", text: "API Error: Claude's response exceeded the output token maximum." }];
			const synthetic = { id: uuid, model: "<synthetic>", role: "assistant", content, stop_reason: "stop_sequence" };
			print({ type: "assistant", error: "max_output_tokens", message: { ...synthetic, usage: USAGE } });
			end({ is_error: true, num_turns: 1, result: content[0].text });
		} else {
			messages.push({ role: "assistant", content: answer.message.content });
			if (answer.denial) messages.push(answer.denial);
			const within = '{"status":"allowed","isUsingOverage":false}';
			print({ type: "rate_limit_event", rate_limit_info: JSON.parse(env.FAKE_RATE_LIMIT ?? within) });
			const errors = ["Reached maximum number of turns (1)"];
			end(answer.denial ? { subtype: "error_max_turns", is_error: true, num_turns: 2, errors } : { num_turns: 1 });
		}
		// What no turn waits for stays in the output until the next one reads it.
		const stray = { type: "result", subtype: "error_during_execution", is_error: true, num_turns: 0 };
		if (env.FAKE_STALE_RESULT === "foreign") print({ ...stray, user_message_uuids: ["other"] });
		if (env.FAKE_STALE_RESULT === "bare") print(stray);
	}
}

if (args[0] === "--version") {
	console.log("2.1.358 (Claude Code)");
} else if (args[0] === "auth" && args[1] === "status") {
	if (env.FAKE_STATUS_GATE) await gateOpened(env.FAKE_STATUS_GATE);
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
