#!/usr/bin/env node
// Stands in for `agy`: lists models, and serves an ACP session that calls Pi Roam's `read` tool once per prompt.
// `FAKE_AGY` picks what it does otherwise, as `<mode>` or `<mode>:<how often>`; what it was asked goes to
// `FAKE_AGY_LOG`, a JSON value per line.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const [command, , data] = process.argv.slice(2);
const [mode, times = "0"] = (process.env.FAKE_AGY ?? "").split(":");

const fail = (message) => {
	console.error(message);
	process.exit(1);
};

// An agy that says neither its version, nor whose login it has, nor the plan.
const nameless = mode.startsWith("nameless");
if (command === "--version") {
	if (nameless) fail("unknown flag");
	console.log("9.9.9");
}
if (command === "login") console.log(nameless ? "Signed in." : "Signed in as ann@example.com (Google OAuth).");
if (command === "usage") {
	if (mode === "broken") fail("access_token=abc123 network down");
	const buckets = [{ id: "gemini-weekly", window: "weekly", remaining_fraction: 0.75 }];
	const body = { status: "SUCCESS", command: { data: { groups: [{ name: "Gemini Models", buckets }] } } };
	console.log(`Reading usage...\n${JSON.stringify(body)}`);
}
if (command === "models") {
	// A check that takes its time, until the case lets it go on.
	const release = process.env.FAKE_AGY_LIST_RELEASE;
	while (release && !fs.existsSync(release)) await new Promise((resolve) => setTimeout(resolve, 5));
	if (mode === "logged-out") fail("Error: Please sign in to view available models.");
	if (mode.endsWith("broken")) fail("network down");
	if (mode === "models-hang") setInterval(() => {}, 1000);
	else {
		console.log(
			"Fetching available models...\ngemini-x-high\tGemini X (High)\ngemini-x-low\tGemini X (Low)\nsolo\tSolo (Beta)",
		);
	}
}
if (command === "acp") serveAcp();

function serveAcp() {
	const logFile = process.env.FAKE_AGY_LOG;
	const logged = () => (logFile && fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").trim().split("\n") : []);
	const log = (entry) => logFile && fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
	const bridge = JSON.parse(fs.readFileSync(path.join(data, "config/mcp_config.json"), "utf8")).mcpServers.pi_roam;
	const earlierStarts = logged().filter((line) => line.startsWith('{"start"')).length;
	log({ start: data });
	let prompts = 0;
	let permissionAnswer;

	const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
	const update = (value) => send({ method: "session/update", params: { sessionId: "s", update: value } });
	const say = (sessionUpdate, text) => update({ sessionUpdate, content: { type: "text", text } });
	const usage = (used, inputTokens, outputTokens) =>
		update({
			sessionUpdate: "usage_update",
			used,
			size: 1000,
			_meta: { antigravity: { turnUsage: { inputTokens, outputTokens } } },
		});
	const read = async (file) => {
		const response = await fetch(bridge.serverUrl, {
			method: "POST",
			headers: bridge.headers,
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: file,
				method: "tools/call",
				params: { name: "read", arguments: { path: file, limit: 10 } },
			}),
		});
		const { result } = await response.json();
		log({ answer: [file, result.content[0].text, result.isError === true] });
		return result.content[0].text;
	};
	const released = async () => {
		while (!fs.existsSync(process.env.FAKE_AGY_RELEASE)) await new Promise((resolve) => setTimeout(resolve, 5));
	};

	const answerPrompt = async () => {
		prompts++;
		if (mode === "startup-error" && earlierStarts < Number(times)) {
			say("agent_thought_chunk", "Starting");
			say("agent_message_chunk", "error: failed to construct executor: plan model not specified");
			return "end_turn";
		}
		if (mode === "empty" && prompts <= Number(times)) {
			say("agent_thought_chunk", "Hm.");
			return "end_turn";
		}
		if (mode === "refused" && prompts === 1) {
			const { promise, resolve } = Promise.withResolvers();
			permissionAnswer = resolve;
			const options = [
				{ optionId: "yes", kind: "allow_once" },
				{ optionId: "no", kind: "reject_once" },
			];
			send({
				id: "ask",
				method: "session/request_permission",
				params: { toolCall: { name: "run_command", args: {} }, options },
			});
			log({ permission: (await promise).outcome });
			return "cancelled";
		}
		if (mode === "stop") return times;
		if (mode === "slow") {
			say("agent_thought_chunk", "Hm.");
			say("agent_message_chunk", "x".repeat(200));
			await released();
			say("agent_message_chunk", "Done.");
			return "end_turn";
		}
		let said = "no tools";
		if (bridge !== undefined && mode !== "empty" && mode !== "refused" && mode !== "startup-error") {
			usage(100, 90, 10);
			if (mode === "parallel") said = (await Promise.all([read("a.txt"), read("b.txt")])).join(" and ");
			else if (mode === "late") {
				said = (await Promise.all([read("a.txt"), released().then(() => read("b.txt"))])).join(" and ");
			} else said = await read("a.txt");
		}
		if (mode !== "uncounted") usage(130, 210, 20);
		say("agent_message_chunk", `got ${said}`);
		return "end_turn";
	};

	readline.createInterface({ input: process.stdin }).on("line", async (line) => {
		const { id, method, params, result } = JSON.parse(line);
		if (id === "ask") permissionAnswer(result);
		if (method === "initialize" && mode !== "start-hang") send({ id, result: {} });
		if (method === "session/new") {
			const _meta = { antigravity: { tier: { name: "Google AI Pro" } } };
			send({ id, result: { sessionId: "s", ...(nameless ? {} : { _meta }) } });
		}
		if (method === "session/set_config_option") {
			log({ option: [params.configId, params.value] });
			send({ id, result: {} });
		}
		if (method === "session/close") send({ id, result: {} });
		if (method === "session/cancel") log({ cancelled: true });
		if (method !== "session/prompt") return;
		log({ prompt: params.prompt });
		if (mode === "hang") return;
		if (mode === "helper") {
			// It holds agy's pipes and outlives it.
			const helper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
			log({ helper: helper.pid });
			process.exit(3);
		}
		if (mode === "crash") fail("Bearer abcdef0123456789 panic");
		const stopReason = await answerPrompt();
		const counts = mode === "uncounted" ? {} : { usage: { inputTokens: 210, outputTokens: 20 } };
		send({ id, result: { stopReason, ...counts } });
	});
}
