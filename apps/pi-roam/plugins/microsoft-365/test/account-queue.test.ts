// Calls on a mailbox take turns, and one Microsoft had no room for is made again.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createAccountQueue, retryWhileThrottled } from "../account-queue.ts";

describe("createAccountQueue", () => {
	it("runs at most three at once for an account, all of them in the end, a failed one too", async () => {
		const inTurn = createAccountQueue();
		let now = 0;
		let most = 0;
		const work = (fails: boolean) => async () => {
			most = Math.max(most, ++now);
			await new Promise((done) => setImmediate(done));
			now--;
			if (fails) throw new Error("no");
			return 1;
		};
		const all = Array.from({ length: 20 }, (_none, index) => inTurn("ann", work(index % 4 === 0)));
		const settled = await Promise.allSettled(all);
		assert.equal(settled.filter(({ status }) => status === "fulfilled").length, 15);
		assert.deepEqual([most, now], [3, 0]);
		assert.equal(await inTurn("ann", work(false)), 1, "its places are free again");
	});
});

describe("retryWhileThrottled", () => {
	it("asks again only while Microsoft has no room, and gives up in the end", async () => {
		const answers = [429, 429, 202];
		const busy = (status: number) => new Response(null, { status, headers: { "retry-after": "0.001" } });
		assert.equal((await retryWhileThrottled(async () => busy(answers.shift()!))).status, 202);
		for (const [status, times] of [
			[500, 1],
			[429, 4],
		] as const) {
			let sent = 0;
			const answer = await retryWhileThrottled(async () => {
				sent++;
				return busy(status);
			});
			assert.deepEqual([answer.status, sent], [status, times]);
		}
	});
});
