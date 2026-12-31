// The loopback MCP server on its own, asked as agy asks it: who gets in, what a batch answers, and what its close
// leaves.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import http from "node:http";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { Tool } from "@earendil-works/pi-roam/v1/worker";
import { ToolBridge, type ToolRoute } from "../tool-bridge.ts";
import { eventually, READ_TOOL } from "./agy-test-run.ts";

// The bridge passes a tool's schema on as it is; the literal has the shape pi-ai's `Tool` names by a schema type.
const TOOLS = [READ_TOOL as unknown as Tool];
const call = (id: number, file: string) => ({
	jsonrpc: "2.0",
	id,
	method: "tools/call",
	params: { name: "read", arguments: { path: file } },
});
const textResult = (text: string) => ({ content: [{ type: "text" as const, text }] });

let bridge: ToolBridge;
let route: ToolRoute;
beforeEach(async () => {
	bridge = new ToolBridge();
	route = await bridge.openRoute(TOOLS);
});
afterEach(() => bridge.close());

const post = (body: unknown, to: Partial<{ url: string; headers: Record<string, string> }> = {}) =>
	fetch(to.url ?? route.config.url, {
		method: "POST",
		headers: to.headers ?? { ...route.config.headers },
		body: typeof body === "string" ? body : JSON.stringify(body),
	});

describe("the bridge's door", () => {
	it("listens on the loopback interface only", () => {
		assert.equal(new URL(route.config.url).hostname, "127.0.0.1");
	});

	it("opens only with both the path's token and the header's", async () => {
		const other = await bridge.openRoute(TOOLS);
		const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
		assert.equal((await post(ping)).status, 200);
		assert.equal((await post(ping, { headers: {} })).status, 403);
		assert.equal((await post(ping, { headers: { ...other.config.headers } })).status, 403);
		assert.equal((await post(ping, { url: route.config.url.replace(/[a-f0-9]+$/, "0") })).status, 404);
		assert.equal((await fetch(route.config.url, { headers: { ...route.config.headers } })).status, 405);
	});

	it("refuses what is no JSON, and a body over 32 MiB", async () => {
		assert.equal((await post("{")).status, 400);
		assert.equal((await post(" ".repeat(32 * 1024 * 1024 + 1))).status, 413);
	});
});

describe("the bridge's answers", () => {
	it("lists the tools the route has now", async () => {
		route.tools = [{ ...TOOLS[0]!, name: "write" }];
		const answer = await (await post({ jsonrpc: "2.0", id: 1, method: "tools/list" })).json();
		const { name: _name, parameters: inputSchema, ...rest } = READ_TOOL;
		assert.deepEqual(answer, { jsonrpc: "2.0", id: 1, result: { tools: [{ name: "write", ...rest, inputSchema }] } });
	});

	it("answers every request of a batch, and nothing for its notifications", async () => {
		const answering = post([
			{ jsonrpc: "2.0", id: 1, method: "ping" },
			{ jsonrpc: "2.0", method: "notifications/initialized" },
			call(2, "a"),
			call(3, "b"),
			"nonsense",
		]);
		const parked = await eventually(() => route.parked.length === 2 && route.parked);
		assert.deepEqual(
			parked.map(({ name, args }) => [name, args]),
			[
				["read", { path: "a" }],
				["read", { path: "b" }],
			],
		);
		// The other way round: each answer goes to its own request.
		route.answer(parked[1]!.toolCallId, textResult("B"));
		route.answer(parked[0]!.toolCallId, textResult("A"));
		assert.deepEqual(await (await answering).json(), [
			{ jsonrpc: "2.0", id: 1, result: {} },
			{ jsonrpc: "2.0", id: 2, result: textResult("A") },
			{ jsonrpc: "2.0", id: 3, result: textResult("B") },
			{ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } },
		]);
	});

	it("accepts a notification without an answer, alone or in a batch", async () => {
		const notification = { jsonrpc: "2.0", method: "notifications/initialized" };
		for (const body of [notification, [notification]]) {
			const response = await post(body);
			assert.deepEqual([response.status, await response.text()], [202, ""]);
		}
	});
});

describe("the bridge's close", () => {
	it("answers what is parked, frees the port and opens no other route", async () => {
		const answering = post(call(1, "a"));
		await eventually(() => route.parked.length === 1);
		// The answer races the end of its connection: agy is gone by then, so either is right.
		const answered = answering.then(
			() => "ended",
			() => "ended",
		);
		await bridge.close();
		assert.equal(await answered, "ended");
		assert.deepEqual(route.parked, []);
		await assert.rejects(post(call(2, "a")), "nothing listens");
		await assert.rejects(bridge.openRoute(TOOLS), /closed/);
		await bridge.close();
	});

	it("of one route cancels its calls and leaves the others", async () => {
		const other = await bridge.openRoute(TOOLS);
		const answering = post(call(1, "a"));
		await eventually(() => route.parked.length === 1);
		route.close();
		const text = "The tool call was cancelled: the session closed.";
		assert.deepEqual(await (await answering).json(), {
			jsonrpc: "2.0",
			id: 1,
			result: { ...textResult(text), isError: true },
		});
		assert.equal((await post(call(2, "a"))).status, 404);
		const ping = await post(
			{ jsonrpc: "2.0", id: 1, method: "ping" },
			{
				url: other.config.url,
				headers: { ...other.config.headers },
			},
		);
		assert.equal(ping.status, 200);
	});
});

describe("a bridge that couldn't listen", () => {
	it("tries again for the next route", async (t) => {
		const fresh = new ToolBridge();
		t.after(() => fresh.close());
		const listen = mock.method(http.Server.prototype, "listen", function (this: http.Server) {
			queueMicrotask(() => this.emit("error", new Error("no port")));
			return this;
		});
		try {
			await assert.rejects(fresh.openRoute(TOOLS), /no port/);
		} finally {
			listen.mock.restore();
		}
		assert.match((await fresh.openRoute(TOOLS)).config.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp\/[a-f0-9]{32}$/);
	});
});
