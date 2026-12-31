// The relay against a stand-in for Anthropic on loopback: one request a turn, rewritten and captured, and where it may
// connect. Real sockets: what is let through and cut off is the point.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import * as http from "node:http";
import { type AddressInfo, connect } from "node:net";
import { describe, it, type TestContext } from "node:test";
import { ClaudeTurnRelay, describeRelayFailure } from "../turn-relay.ts";
import { LEAKED_SECRET } from "./claude-fixture.ts";

const USAGE = { input_tokens: 2, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const START = { type: "message_start", message: { id: "m1", role: "assistant", content: [], usage: USAGE } };

const sse = (...events: object[]) =>
	events.map((event) => `event: message\ndata: ${JSON.stringify(event)}\n\n`).join("");

/** A stand-in for Anthropic answering with `body`, a relay to it, and the requests it got. */
async function relayTo(t: TestContext, body: string) {
	const requests: { readonly body: string; readonly beta: string | undefined }[] = [];
	const upstream = http.createServer(async (request, response) => {
		let text = "";
		for await (const chunk of request) text += chunk;
		requests.push({ body: text, beta: request.headers["anthropic-beta"]?.toString() });
		response.writeHead(200, { "content-type": "text/event-stream", "request-id": "req_test" }).end(body);
	});
	upstream.listen(0, "127.0.0.1");
	await once(upstream, "listening");
	const relay = new ClaudeTurnRelay(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`);
	t.after(async () => {
		await relay.close();
		upstream.close();
	});
	const address = await relay.start();
	const ask = async (text: string, headers: Record<string, string> = {}, path = "/v1/messages") => {
		const response = await fetch(`${address}${path}`, { method: "POST", headers, body: text });
		await response.text();
		await relay.settled();
		return response.status;
	};
	return { relay, address, ask, requests };
}

/** What the server at `address` answers to `requestLine`, sent as it is; empty when it only hangs up. */
async function rawAnswer(address: string, requestLine: string): Promise<string> {
	const socket = connect(Number(new URL(address).port), "127.0.0.1");
	socket.setTimeout(10_000, () => socket.destroy(new Error("the relay didn't answer")));
	socket.write(`${requestLine}\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
	let answer = "";
	for await (const chunk of socket.setEncoding("utf8")) answer += chunk;
	return answer;
}

const WHOLE_ANSWER = sse(
	START,
	{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
	{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hello" } },
	{ type: "content_block_stop", index: 0 },
	{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: USAGE },
	{ type: "message_stop" },
);

describe("the turn relay", () => {
	it("relays one request a turn, rewritten, and captures its answer", async (t) => {
		const { relay, ask, requests } = await relayTo(t, WHOLE_ANSWER);
		const observed: string[] = [];
		const turn = relay.beginTurn({
			onEvent: ({ type }) => observed.push(type),
			rewrite: (body) => ({
				body: Buffer.from(JSON.stringify({ ...JSON.parse(body.toString("utf8")), rewritten: true })),
				betas: ["native-tools-test"],
			}),
		});
		assert.equal(await ask("{}", { "anthropic-beta": "existing-test" }), 200);
		assert.equal(await ask("{}"), 400);
		assert.deepEqual(requests, [{ body: '{"rewritten":true}', beta: "existing-test,native-tools-test" }]);
		assert.deepEqual(
			[turn.used, turn.denied, turn.status, turn.requestId, turn.capture.complete],
			[true, 1, 200, "req_test", true],
		);
		assert.deepEqual(turn.capture.message, {
			...START.message,
			content: [{ type: "text", text: "hello" }],
			stop_reason: "end_turn",
		});
		assert.deepEqual(observed, [
			"message_start",
			"content_block_start",
			"content_block_delta",
			"content_block_stop",
			"message_delta",
			"message_stop",
		]);

		relay.finishTurn();
		assert.equal(await ask("{}"), 400, "none between turns");
		const next = relay.beginTurn();
		assert.equal(await ask('{"turn":2}'), 200);
		assert.equal(requests.at(-1)?.body, '{"turn":2}');
		assert.deepEqual([next.denied, next.capture.complete], [0, true]);
		assert.equal(turn.denied, 2, "the next turn leaves the last one's record alone");
	});

	it("takes no request off its random path, or from a web page", async (t) => {
		const { relay, address, ask, requests } = await relayTo(t, WHOLE_ANSWER);
		const turn = relay.beginTurn();
		assert.match(address, /^http:\/\/127\.0\.0\.1:\d+\/turn\/[\w-]{43}$/u);
		assert.equal(await ask("{}", {}, "/v1/other"), 404);
		assert.equal(await ask("{}", { origin: "https://example.com" }), 404);
		assert.equal((await fetch(new URL("/v1/messages", address), { method: "POST", body: "{}" })).status, 404);
		assert.deepEqual([requests.length, turn.used, turn.denied], [0, false, 0]);
	});

	it("refuses a malformed request, and is there for the next one", async (t) => {
		const { relay, address, ask } = await relayTo(t, WHOLE_ANSWER);
		const turn = relay.beginTurn();
		// Any program on this machine can send these, without knowing the path.
		assert.match(await rawAnswer(address, "GET http://[invalid HTTP/1.1"), /^HTTP\/1\.1 400 /u);
		assert.match(await rawAnswer(address, "POST //[ HTTP/1.1"), /^HTTP\/1\.1 400 /u);
		assert.deepEqual([turn.used, turn.denied], [false, 0]);
		assert.equal(await ask("{}"), 200);
	});

	it("drops a request it fails at in any other way, and is there for the next one", async (t) => {
		const { relay, address, ask } = await relayTo(t, WHOLE_ANSWER);
		relay.beginTurn();
		const reported = t.mock.method(console, "error", () => {});
		const failing = t.mock.method(http.ServerResponse.prototype, "writeHead", () => {
			throw new Error(`surprise ${LEAKED_SECRET}`);
		});
		assert.equal(await rawAnswer(address, "GET / HTTP/1.1"), "");
		failing.mock.restore();
		assert.equal(reported.mock.callCount(), 1);
		const [line] = reported.mock.calls[0]!.arguments;
		assert.match(String(line), /claude-code-provider: the relay failed at a request: .*surprise <redacted>/u);
		assert.equal(await ask("{}"), 200);
	});

	it("tells the error within an otherwise successful stream", async (t) => {
		const error = { type: "overloaded_error", message: "Overloaded" };
		const { relay, ask } = await relayTo(t, sse(START, { type: "error", error }));
		const turn = relay.beginTurn();
		assert.equal(await ask("{}"), 200);
		assert.equal(turn.capture.complete, false);
		assert.equal(turn.errorText(), "overloaded_error: Overloaded");
		assert.equal(turn.capture.error?.type, "overloaded_error");
	});

	it("connects to HTTPS, or to this machine, and nowhere else", () => {
		for (const address of [
			"https://api.anthropic.com",
			"http://127.0.0.1:1",
			"http://localhost:1",
			"http://[::1]:1",
		]) {
			assert.doesNotThrow(() => new ClaudeTurnRelay(address), address);
		}
		for (const address of [
			"http://api.anthropic.com",
			"https://user:key@api.anthropic.com",
			"https://a.com/?key=1",
		]) {
			assert.throws(() => new ClaudeTurnRelay(address), /must be HTTPS or a loopback HTTP fixture/u, address);
		}
	});

	it("describes failures with their error code and nested errors", () => {
		const refused = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" });
		assert.equal(describeRelayFailure(refused), "Error: connect ECONNREFUSED 127.0.0.1:1");
		const timeout = Object.assign(new Error("connect ETIMEDOUT 10.0.0.1:443"), { code: "ETIMEDOUT" });
		const every = Object.assign(new AggregateError([refused, timeout]), { code: "ETIMEDOUT" });
		assert.equal(
			describeRelayFailure(every),
			"AggregateError (ETIMEDOUT) [Error: connect ECONNREFUSED 127.0.0.1:1; Error: connect ETIMEDOUT 10.0.0.1:443]",
		);
		assert.equal(describeRelayFailure(Object.assign(new Error(""), { code: "ECONNRESET" })), "Error (ECONNRESET)");
		assert.equal(describeRelayFailure("nope"), "UnknownError");
	});
});
