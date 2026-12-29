// The gate on an agent's change: no answer parks it, a yes to that same call runs it, anything else refuses it. The
// request itself is raised only on a live session, so each case starts with one already asked.
import assert from "node:assert/strict";
import { it } from "node:test";
import { WRITE_TOOL } from "../contract.ts";
import { approveWrites, callText } from "../worker.ts";

const CALL = { method: "POST", path: "/me/sendMail", body: { message: { subject: "Hi" } } };

/** What the gate answers a `write` of `call` when a person was asked about `asked` and the request ended as `value`. */
async function gate(name: string, call: unknown, asked: unknown, value: object) {
	// oxlint-disable-next-line typescript/no-explicit-any -- The hook's own shape is Durable's
	const { handlers } = approveWrites() as any;
	const api = {
		memo: async () => ({ request: "r", call: callText(asked) }),
		readSignal: async () => ({ kind: "value", value }),
	};
	return handlers.beforeTool({ name, id: "1", arguments: { call } }, api, {});
}

it("runs a call a person said yes to, and no other", async () => {
	const yes = { status: "resolved", result: { allow: true } };
	assert.equal(await gate(WRITE_TOOL, CALL, CALL, yes), undefined);
	const changed = await gate(WRITE_TOOL, { ...CALL, path: "/me/messages/1" }, CALL, yes);
	assert.match(changed.block, /changed/);
});

it("refuses a no, a declined and an expired one", async () => {
	for (const value of [
		{ status: "resolved", result: { allow: false } },
		{ status: "declined" },
		{ status: "expired" },
	]) {
		assert.ok((await gate(WRITE_TOOL, CALL, CALL, value)).block, value.status);
	}
});

it("leaves reads alone, and shows a person the whole call", async () => {
	assert.equal(await gate("michalvavra__microsoft_365__connection__read", CALL, CALL, {}), undefined);
	assert.match(callText(CALL), /^POST \/me\/sendMail\n[\s\S]*"subject": "Hi"/);
});

it("never shows a person less than what would run", async () => {
	const long = await gate(WRITE_TOOL, { ...CALL, body: "x".repeat(30_000) }, CALL, {});
	assert.match(long.block, /too long/);
});
