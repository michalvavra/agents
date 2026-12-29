#!/usr/bin/env node
// The MCP server that lists Pi's tools to Claude Code and runs none of them: a call is denied here, and Pi makes it
// itself from the model's answer. Started by Claude Code as its own process, so it is plain JavaScript without imports of
// the plugin's. Its argument is the file with the tools.

import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";

const manifestPath = process.argv[2];
if (!manifestPath) process.exit(2);
const tools = JSON.parse(await readFile(manifestPath, "utf8"));

/** The result of a call of `method`; an empty one for a method that needs no answer of its own. */
function resultOf(method) {
	switch (method) {
		case "initialize":
			return {
				protocolVersion: "2024-11-05",
				capabilities: { tools: {} },
				serverInfo: { name: "pi-inert-tool-inventory", version: "1" },
			};
		case "tools/list":
			return { tools };
		case "tools/call":
			return {
				isError: true,
				content: [{ type: "text", text: "Denied: Claude Code tools are inert; only Pi executes tools." }],
			};
		default:
			return {};
	}
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY })) {
	let request;
	try {
		request = JSON.parse(line);
	} catch {
		// Not a message: MCP's transport has one per line.
		continue;
	}
	// A notification has no id and gets no answer.
	if (request.id === undefined) continue;
	process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: request.id, result: resultOf(request.method) })}\n`);
}
