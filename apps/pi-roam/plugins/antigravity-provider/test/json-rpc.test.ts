// JSON-RPC over lines, fed by hand: framing, noise between messages, timeouts and the end.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { JsonRpcSession, MAX_FRAME_LENGTH } from "../json-rpc.ts";

function rpc() {
	const sent: unknown[] = [];
	const notified: unknown[] = [];
	let overflows = 0;
	const session = new JsonRpcSession({
		send: (line) => sent.push(JSON.parse(line)),
		onRequest: (method, params) => {
			if (method === "fail") throw new Error("no");
			return params;
		},
		onNotification: (method, params) => notified.push([method, params]),
		onOverflow: () => overflows++,
	});
	return { session, sent, notified, overflows: () => overflows };
}

describe("a JSON-RPC session", () => {
	it("answers a request with its own result or error, however the lines are cut", async () => {
		const { session, sent } = rpc();
		const [good, bad] = [session.request("one", {}), session.request("two", {})];
		assert.deepEqual(sent, [
			{ jsonrpc: "2.0", id: 1, method: "one", params: {} },
			{ jsonrpc: "2.0", id: 2, method: "two", params: {} },
		]);
		session.feed('{"id":2,"error":{"code":-1,"message":"bro');
		session.feed('ken"}}\r\n{"id":1,"result":5}\n');
		assert.equal(await good, 5);
		await assert.rejects(bad, /^Error: two: broken \(-1\)$/);
	});

	it("passes over lines that are no messages, and reads one behind a browser's notice", () => {
		const { session, notified } = rpc();
		const notice = "Opening in existing browser session.";
		session.feed(`hello\nnull\n3\n\n${notice}\n${notice}{"method":"a","params":1}\n`);
		session.feed(`{"method":"b","params":"${notice}"}\n`);
		assert.deepEqual(notified, [
			["a", 1],
			["b", notice],
		]);
	});

	it("answers the other side's requests, a thrown error as one", async () => {
		const { session, sent } = rpc();
		session.feed('{"id":"x","method":"echo","params":[1]}\n');
		await new Promise(setImmediate);
		session.feed('{"id":7,"method":"fail"}\n');
		await new Promise(setImmediate);
		assert.deepEqual(sent, [
			{ jsonrpc: "2.0", id: "x", result: [1] },
			{ jsonrpc: "2.0", id: 7, error: { code: -32000, message: "no" } },
		]);
	});

	it("fails a request its timeout passed, and every one when it closes", async () => {
		const { session, sent } = rpc();
		await assert.rejects(session.request("slow", {}, 1), /slow timed out after 1ms/);
		const waiting = session.request("next", {});
		session.close(new Error("gone"));
		await assert.rejects(waiting, /gone/);
		await assert.rejects(session.request("late", {}), /gone/);
		session.notify("late", {});
		assert.equal(sent.length, 2, "nothing is sent any more");
	});

	it("closes over a line without an end", async () => {
		const { session, overflows } = rpc();
		const waiting = session.request("one", {});
		session.feed("x".repeat(MAX_FRAME_LENGTH));
		assert.equal(overflows(), 0);
		session.feed("x");
		await assert.rejects(waiting, /frame overflow/);
		assert.equal(overflows(), 1);
	});
});
