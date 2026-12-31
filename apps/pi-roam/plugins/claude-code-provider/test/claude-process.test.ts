// Waiting for a process's lines: in order, across chunks, and each wait's own end.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import { NativeEventQueue } from "../claude-process.ts";
import { LEAKED_SECRET } from "./claude-fixture.ts";

const FOREVER_MS = 60_000;

describe("the native event queue", () => {
	it("gives events in order, then nothing once the output ended", async () => {
		const output = new PassThrough();
		const queue = new NativeEventQueue(output);
		const first = queue.next(undefined, FOREVER_MS);
		output.write('{"type":"res');
		output.write('ult","num_turns":1}\n\n{"type":"result","num_turns":2}\n');
		output.end();
		assert.deepEqual(await first, { type: "result", num_turns: 1 });
		assert.deepEqual(await queue.next(undefined, FOREVER_MS), { type: "result", num_turns: 2 });
		assert.equal(await queue.next(undefined, FOREVER_MS), undefined);
	});

	it("fails for a line that is no event, quoting it, after the events before it", async () => {
		const output = new PassThrough();
		const queue = new NativeEventQueue(output);
		output.end('{"type":"result"}\nnot json\n');
		assert.deepEqual(await queue.next(undefined, FOREVER_MS), { type: "result" });
		await assert.rejects(queue.next(undefined, FOREVER_MS), {
			message: "Invalid Claude Code stream-json output: not json",
		});
	});

	it("quotes no secret of such a line, in its cause neither", async () => {
		const output = new PassThrough();
		const queue = new NativeEventQueue(output);
		output.end(`${"x ".repeat(100)}${LEAKED_SECRET} end\n`);
		await assert.rejects(queue.next(undefined, FOREVER_MS), (error: Error) => {
			assert.doesNotMatch(inspect(error), /s3cr3t/u);
			assert.match(error.message, /x <redacted> end$/u);
			return true;
		});
	});

	it("ends a wait at its timeout or its signal, and gives the next event to the next wait", async () => {
		const output = new PassThrough();
		const queue = new NativeEventQueue(output);
		await assert.rejects(queue.next(undefined, 1), { message: "Claude Code stream timed out" });
		const reason = new Error("no longer wanted");
		const stop = new AbortController();
		const waiting = queue.next(stop.signal, FOREVER_MS);
		stop.abort(reason);
		await assert.rejects(waiting, reason);
		output.write('{"type":"result"}\n');
		assert.deepEqual(await queue.next(undefined, FOREVER_MS), { type: "result" });
	});
});
