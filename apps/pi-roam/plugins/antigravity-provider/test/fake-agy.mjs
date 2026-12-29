#!/usr/bin/env node
// Stands in for `agy`: lists models, and serves an ACP session that calls Pi Roam's `read` tool once per prompt.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const [command, , data] = process.argv.slice(2);
if (command === "--version") console.log("9.9.9");
if (command === "login") console.log("Signed in as ann@example.com (Google OAuth).");
if (command === "models") {
	if (process.env.FAKE_AGY === "logged-out") {
		console.error("Error: Please sign in to view available models.");
		process.exit(1);
	}
	if (process.env.FAKE_AGY === "broken") {
		console.error("network down");
		process.exit(1);
	}
	console.log(
		"Fetching available models...\ngemini-x-high\tGemini X (High)\ngemini-x-low\tGemini X (Low)\nsolo\tSolo (Beta)",
	);
}
if (command === "acp") {
	const log = (entry) =>
		process.env.FAKE_AGY_LOG && fs.appendFileSync(process.env.FAKE_AGY_LOG, `${JSON.stringify(entry)}\n`);
	const bridge = JSON.parse(fs.readFileSync(path.join(data, "config/mcp_config.json"), "utf8")).mcpServers.pi_roam;
	log({ start: data });
	const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
	const update = (value) => send({ method: "session/update", params: { sessionId: "s", update: value } });
	const usage = (used, inputTokens, outputTokens) =>
		update({
			sessionUpdate: "usage_update",
			used,
			size: 1000,
			_meta: { antigravity: { turnUsage: { inputTokens, outputTokens } } },
		});
	readline.createInterface({ input: process.stdin }).on("line", async (line) => {
		const { id, method, params } = JSON.parse(line);
		if (method === "initialize") send({ id, result: {} });
		if (method === "session/new")
			send({ id, result: { sessionId: "s", _meta: { antigravity: { tier: { name: "Google AI Pro" } } } } });
		if (method === "session/set_config_option") {
			log({ option: [params.configId, params.value] });
			send({ id, result: {} });
		}
		if (method === "session/close") send({ id, result: {} });
		if (method !== "session/prompt") return;
		log({ prompt: params.prompt });
		if (process.env.FAKE_AGY === "hang") return;
		let said = "no tools";
		if (bridge !== undefined) {
			usage(100, 90, 10);
			const answer = await fetch(bridge.serverUrl, {
				method: "POST",
				headers: bridge.headers,
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "tools/call",
					params: { name: "read", arguments: { path: "a.txt" } },
				}),
			});
			said = (await answer.json()).result.content[0].text;
		}
		usage(130, 210, 20);
		update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: `got ${said}` } });
		send({ id, result: { stopReason: "end_turn", usage: { inputTokens: 210, outputTokens: 20 } } });
	});
}
