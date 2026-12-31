// What keeps the page quick and whole: reads outlive who asked, are shared, and end at their limit.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT, type Ctx, type PiRoamPrincipal, withCancel } from "@earendil-works/pi-roam/v1";
import { BackgroundReads } from "../background-reads.server.ts";

/** Someone who asks, and may leave. */
function caller() {
	const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
	// No read of these cases looks at who asked.
	return { ctx: context as Ctx<PiRoamPrincipal>, leave: () => cancel() };
}

describe("a background read", () => {
	it("goes on when who asked leaves, and the next one to ask gets it", async () => {
		const reads = new BackgroundReads(60_000);
		const server = caller();
		const lived = reads.live(server.ctx);
		const answer = Promise.withResolvers<void>();
		const events: string[] = [];
		const read = {
			read: async (ctx: Ctx<PiRoamPrincipal>) => {
				events.push("asked");
				await answer.promise;
				ctx.abortSignal?.throwIfAborted();
				events.push("read");
			},
			failed: (error: unknown) => void events.push(`failed: ${String(error)}`),
		};
		const phone = caller();
		const first = reads.run("a", read, phone.ctx);
		phone.leave();
		await assert.rejects(first);
		assert.deepEqual(events, ["asked"], "still out as the next one asks");
		const second = reads.run("a", read, caller().ctx);
		answer.resolve();
		await second;
		assert.deepEqual(events, ["asked", "read"]);
		server.leave();
		await lived;
	});

	it("fails at its limit when it hangs, and the next one runs", async () => {
		const reads = new BackgroundReads(20);
		const events: string[] = [];
		const failed = (error: unknown) => void events.push(String(error));
		await reads.run("a", { read: () => new Promise(() => {}), failed }, caller().ctx);
		assert.deepEqual(events, ["Error: No answer within 0.02 seconds."]);
		await reads.run("a", { read: async () => void events.push("read"), failed }, caller().ctx);
		assert.deepEqual(events.slice(1), ["read"]);
	});

	it("is no failure when the server itself goes", async () => {
		const reads = new BackgroundReads(60_000);
		const server = caller();
		const lived = reads.live(server.ctx);
		const failures: unknown[] = [];
		const answer = Promise.withResolvers<void>();
		const running = reads.run(
			"a",
			{ read: () => answer.promise, failed: (error) => void failures.push(error) },
			caller().ctx,
		);
		server.leave();
		answer.reject(new Error("the server stopped"));
		await running;
		await lived;
		assert.deepEqual(failures, []);
	});
});
