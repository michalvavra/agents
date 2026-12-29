// Turns through real processes of the fake CLI: which ones a warm process answers, when one is ended, and how a failure
// of Anthropic's reaches Pi. A line in the process log per process started says which process answered.

import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { type AssistantMessage, isRetryableAssistantError } from "@earendil-works/pi-ai";
import { checkClaudeCli } from "../claude-cli.ts";
import type { ClaudeTurnInput } from "../claude-process.ts";
import {
	answeredFrame,
	assistantFrame,
	fakeClaudeCommand,
	fakeTurn,
	testFolder,
	testPool,
	userFrame,
} from "./claude-fixture.ts";

const ECHO = { type: "object", properties: { value: { type: "string" } } };
const ECHO_TOOL: Partial<ClaudeTurnInput> = {
	manifest: [{ name: "echo", description: "Echo a value", inputSchema: ECHO }],
	extraBody: { tools: [{ name: "mcp__pi__echo", description: "Echo a value", input_schema: ECHO }] },
};

/** A pool over the fake CLI: `ask` runs a turn there, `started` says how many processes there were. */
async function fakePool(t: TestContext) {
	const folder = await testFolder(t);
	const command = await fakeClaudeCommand(folder);
	const log = join(folder, "processes.log");
	const pool = testPool(t);
	const ask = (frames: ClaudeTurnInput["frames"], { env, ...rest }: Partial<ClaudeTurnInput> = {}) => {
		const expected = { FAKE_EXPECTED_CWD: folder, FAKE_EXPECTED_PROMPT: "system", FAKE_PROCESS_LOG: log };
		return pool.run(fakeTurn(command, frames, { cwd: folder, ...rest, env: { ...expected, ...env } }));
	};
	const started = async () => (await readFile(log, "utf8")).trim().split("\n").length;
	return { pool, ask, started, command };
}

/** The history after "one" was answered with `content`, and the next message. */
const continued = (content: unknown[], next = "two") => [
	answeredFrame("one"),
	// Replay tags answers with their model; that must not break the continuation.
	assistantFrame(content, "opus"),
	userFrame(next),
];

describe("the Claude Code process pool", () => {
	it("answers a replayed history without an inherited API key", async (t) => {
		const { ask, pool } = await fakePool(t);
		const events: string[] = [];
		const history = [answeredFrame("old"), assistantFrame([{ type: "text", text: "old reply" }]), userFrame("new")];
		const output = await ask(history, {
			env: { ANTHROPIC_API_KEY: "pi-test-dummy" },
			onEvent: ({ type }) => events.push(type),
		});
		assert.deepEqual([output.message.id, output.message.stop_reason], ["m_fake", "end_turn"]);
		assert.equal(output.usage.input_tokens, 3);
		assert.deepEqual(output.relay, { upstreamRequests: 0, blockedRequests: 0, requestId: undefined });
		assert.equal(events.at(-1), "message_stop");
		assert.equal(pool.warmCount, 0, "a turn without a session keeps no process");
	});

	it("continues a linear conversation in its warm process, and starts a new one for a branch", async (t) => {
		const { ask, pool, started } = await fakePool(t);
		const session = { sessionId: "stable" };
		const first = await ask([userFrame("one")], session);
		const second = await ask(continued(first.message.content), session);
		assert.deepEqual([second.message.id, await started(), pool.warmCount], ["m_fake_2", 1, 1]);
		const branched = await ask([userFrame("branch")], session);
		assert.deepEqual([branched.message.id, await started(), pool.warmCount], ["m_fake", 2, 1]);
	});

	it("starts a new process once a setting changed", async (t) => {
		const { ask, started } = await fakePool(t);
		const session = { sessionId: "stable" };
		const first = await ask([userFrame("one")], session);
		const second = await ask(continued(first.message.content), { ...session, model: "haiku" });
		assert.deepEqual([second.message.id, await started()], ["m_fake", 2]);
	});

	// D1's other half: what a cache refresh would do, and why the models have no cache lifetime.
	it("ends the warm process for a request with another output cap", async (t) => {
		const { ask, started } = await fakePool(t);
		const session = { sessionId: "stable" };
		const first = await ask([userFrame("one")], session);
		await ask([userFrame("one")], { ...session, extraBody: { tools: [], max_tokens: 1 } });
		const second = await ask(continued(first.message.content), session);
		assert.deepEqual([second.message.id, await started()], ["m_fake", 3]);
	});

	it("keeps at most two warm processes, the last used", async (t) => {
		const { ask, pool, started } = await fakePool(t);
		const first = await ask([userFrame("one")], { sessionId: "first" });
		for (const sessionId of ["second", "third"]) {
			const { message } = await ask([userFrame("one")], { sessionId });
			assert.deepEqual(message.content, first.message.content);
		}
		assert.deepEqual([pool.warmCount, await started()], [2, 3]);
		const third = await ask(continued(first.message.content), { sessionId: "third" });
		assert.deepEqual([third.message.id, await started()], ["m_fake_2", 3]);
		const evicted = await ask(continued(first.message.content), { sessionId: "first" });
		assert.deepEqual([evicted.message.id, await started()], ["m_fake", 4]);
	});

	it("keeps a warm process for five minutes", async (t) => {
		t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
		const { ask, pool } = await fakePool(t);
		await ask([userFrame("one")], { sessionId: "idle" });
		// Another session's end waits for the changes before it, an expiry's too.
		const expired = () => pool.closeSessions("none");
		t.mock.timers.tick(5 * 60 * 1000 - 1);
		await expired();
		assert.equal(pool.warmCount, 1);
		t.mock.timers.tick(1);
		await expired();
		assert.equal(pool.warmCount, 0);
	});

	it("keeps no process after a tool call, whose result it doesn't have", async (t) => {
		const { ask, pool, started } = await fakePool(t);
		const session = { sessionId: "tool", ...ECHO_TOOL };
		const call = await ask([userFrame("call-tool")], session);
		assert.deepEqual([call.message.stop_reason, pool.warmCount], ["tool_use", 0]);
		const result = { type: "tool_result", tool_use_id: "tool_fake", content: "echoed" };
		const after = await ask(
			[
				answeredFrame("call-tool"),
				assistantFrame(call.message.content),
				{ type: "user", message: { role: "user", content: [result] } },
			],
			session,
		);
		assert.deepEqual([after.message.id, await started()], ["m_fake", 2]);
	});

	it("skips an earlier message's late result", async (t) => {
		const { ask, started } = await fakePool(t);
		const session = { sessionId: "stale", env: { FAKE_STALE_RESULT: "foreign" } };
		const first = await ask([userFrame("one")], session);
		const second = await ask(continued(first.message.content), session);
		assert.deepEqual([second.message.id, await started()], ["m_fake_2", 1]);
	});

	it("sends a warm turn that failed before any output once more, to a new process", async (t) => {
		const { ask, started } = await fakePool(t);
		const session = { sessionId: "stale", env: { FAKE_STALE_RESULT: "bare" } };
		const first = await ask([userFrame("one")], session);
		const second = await ask(continued(first.message.content), session);
		assert.deepEqual([second.message.id, await started()], ["m_fake", 2]);
	});

	it("ends a session's warm process alone, then every one, and takes no turn once closed", async (t) => {
		const { ask, pool } = await fakePool(t);
		for (const sessionId of ["first", "second"]) await ask([userFrame("one")], { sessionId });
		await pool.closeSessions("first");
		assert.equal(pool.warmCount, 1);
		await pool.closeSessions();
		assert.equal(pool.warmCount, 0);
		await pool.close();
		await assert.rejects(ask([userFrame("one")]), { message: "Claude Code's processes are closed" });
	});

	it("rejects with the signal's reason and keeps no process", async (t) => {
		const { ask, pool } = await fakePool(t);
		const stop = new AbortController();
		const reason = new Error("stopped by the person");
		const asked = ask([userFrame("one")], {
			sessionId: "stopped",
			signal: stop.signal,
			onEvent: () => stop.abort(reason),
		});
		await assert.rejects(asked, reason);
		assert.equal(pool.warmCount, 0);
	});

	it("says why a process ended, what a missing login needs, and what a native error said", async (t) => {
		const { ask, command } = await fakePool(t);
		const failing = (env: Record<string, string>) => ask([userFrame("one")], { env });
		await assert.rejects(failing({ FAKE_TURN: "exit" }), {
			message: "Claude Code exited before completing its response (exit 9: out of memory)",
		});
		await assert.rejects(failing({ FAKE_TURN: "nativeError" }), { message: "Claude Code API error: Usage limit" });
		await assert.rejects(ask([userFrame("one")], { env: { PI_CLAUDE_CODE_COMMAND: `${command}-missing` } }), {
			message: /^Claude Code is not installed\./u,
		});
	});

	it("asks for the login first, and passes its failure on instead of a login hint", async (t) => {
		const signedOut = await fakePool(t);
		await assert.rejects(signedOut.ask([userFrame("one")], { env: { FAKE_STATUS: '{"loggedIn":false}' } }), {
			message: /not logged in\. Run `claude auth login`/u,
		});
		const broken = await fakePool(t);
		await assert.rejects(broken.ask([userFrame("one")], { env: { FAKE_STATUS_ERROR: "shim exploded" } }), {
			message: /exit 3.*shim exploded/u,
		});
	});

	it("stops at an answer charged to usage credits, unless a person allows them", async (t) => {
		const { ask } = await fakePool(t);
		const charged = (isUsingOverage: boolean, env: Record<string, string> = {}) => {
			const limit = { status: "allowed_warning", rateLimitType: "five_hour", isUsingOverage };
			return ask([userFrame("one")], { env: { FAKE_RATE_LIMIT: JSON.stringify(limit), ...env } });
		};
		assert.equal((await charged(false)).rateLimit?.isUsingOverage, false);
		await assert.rejects(charged(true), { message: /^Claude Code billing: .*usage credits/u });
		const allowed = await charged(true, { PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS: "1" });
		assert.equal(allowed.rateLimit?.isUsingOverage, true);
	});
});

/** Runs a turn whose request `upstream` answers (none: nobody listens there); its error, and whether Pi retries it. */
async function failingUpstreamTurn(t: TestContext, upstream?: http.RequestListener) {
	const server = http.createServer(upstream);
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const { port } = server.address() as AddressInfo;
	const close = async () => {
		server.close();
		await once(server, "close");
	};
	if (upstream === undefined) await close();
	else t.after(close);
	const { ask } = await fakePool(t);
	const env = { FAKE_TURN: "upstream" };
	const asked = ask([userFrame("hi")], { upstreamUrl: `http://127.0.0.1:${port}`, env });
	const errorMessage = await asked.then(
		() => assert.fail("expected the upstream failure to fail the turn"),
		(error: Error) => error.message,
	);
	const failed = { role: "assistant", stopReason: "error", errorMessage } as AssistantMessage;
	return { message: errorMessage, retryable: isRetryableAssistantError(failed) };
}

async function readRequest(request: http.IncomingMessage): Promise<void> {
	for await (const _chunk of request);
}

const START = {
	type: "message_start",
	message: { id: "m1", role: "assistant", content: [], usage: { input_tokens: 2, output_tokens: 0 } },
};
const sseEvent = (event: object) => `data: ${JSON.stringify(event)}\n\n`;

describe("a turn Anthropic failed", () => {
	it("is retryable when the stream dropped, and Claude Code's own retry is refused", async (t) => {
		const { message, retryable } = await failingUpstreamTurn(t, async (request, response) => {
			await readRequest(request);
			response.writeHead(200, { "content-type": "text/event-stream" });
			// Dropped only once the start is on its way.
			response.write(sseEvent(START), () => response.socket?.destroy());
		});
		assert.match(message, /status 200, capture incomplete/u);
		assert.match(message, /native retries denied 1/u);
		assert.equal(retryable, true);
	});

	it("is retryable when the connection was lost before a response", async (t) => {
		const hangUp = await failingUpstreamTurn(t, async (request) => {
			await readRequest(request);
			request.socket.destroy();
		});
		assert.match(hangUp.message, /connection lost before a response \(status unknown.*Error: socket hang up/u);
		assert.equal(hangUp.retryable, true);
		// Refused outright; the reason is in the error's code.
		const refused = await failingUpstreamTurn(t);
		assert.match(refused.message, /connection lost before a response \(status unknown.*ECONNREFUSED/u);
		assert.equal(refused.retryable, true);
	});

	it("is retryable for 5xx, not for 4xx", async (t) => {
		// 529 (overloaded) is not in Pi's status list and may come without a body.
		const overloaded = await failingUpstreamTurn(t, async (request, response) => {
			await readRequest(request);
			response.writeHead(529).end();
		});
		assert.match(overloaded.message, /upstream server error \(status 529/u);
		assert.equal(overloaded.retryable, true);
		const invalid = await failingUpstreamTurn(t, async (request, response) => {
			await readRequest(request);
			const error = { type: "invalid_request_error", message: "bad request" };
			response.writeHead(400).end(JSON.stringify({ type: "error", error }));
		});
		assert.match(
			invalid.message,
			/Incomplete Claude Code upstream response \(status 400.*upstream said: bad request/u,
		);
		assert.equal(invalid.retryable, false);
	});

	it("is retryable for a passing error within the stream, not for others", async (t) => {
		const streamError = (type: string, message: string) =>
			failingUpstreamTurn(t, async (request, response) => {
				await readRequest(request);
				response.writeHead(200, { "content-type": "text/event-stream" });
				response.end(sseEvent(START) + sseEvent({ type: "error", error: { type, message } }));
			});
		const passing = await streamError("api_error", "Unable to complete this request right now. Please try again.");
		assert.match(passing.message, /upstream server error \(status 200, capture incomplete/u);
		assert.match(passing.message, /upstream said: api_error: Unable to complete this request/u);
		assert.equal(passing.retryable, true);
		const overloaded = await streamError("overloaded_error", "Overloaded");
		assert.match(overloaded.message, /upstream server error \(status 200/u);
		assert.equal(overloaded.retryable, true);
		const invalid = await streamError("invalid_request_error", "bad request");
		assert.match(
			invalid.message,
			/Incomplete Claude Code upstream response \(status 200.*upstream said: invalid_request_error: bad request/u,
		);
		assert.equal(invalid.retryable, false);
	});
});

describe("an API key of the person's", () => {
	it("stays in Pi's own environment", async (t) => {
		const before = process.env.ANTHROPIC_API_KEY;
		t.after(() => {
			if (before === undefined) delete process.env.ANTHROPIC_API_KEY;
			else process.env.ANTHROPIC_API_KEY = before;
		});
		process.env.ANTHROPIC_API_KEY = "pi-test-dummy";
		const { ask, command } = await fakePool(t);
		assert.equal((await ask([userFrame("one")])).message.id, "m_fake");
		assert.equal((await checkClaudeCli({ ...process.env, PI_CLAUDE_CODE_COMMAND: command })).kind, "signedIn");
		assert.equal(process.env.ANTHROPIC_API_KEY, "pi-test-dummy");
	});
});
