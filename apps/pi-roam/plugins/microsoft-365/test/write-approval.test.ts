// The gate on an agent's change: a yes to that same call runs it, anything else refuses it. The request itself is raised
// only on a live session, so each case starts with one already asked.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { approveGraphWrites, graphCallText, WRITE_TOOL } from "../write-approval.ts";

const CALL = { method: "POST", path: "/me/sendMail", body: { message: { subject: "Hi" } } };

type GateDecision = { readonly block?: string; readonly sleep?: { readonly signals: readonly unknown[] } } | undefined;

/** The hook as Durable calls it. */
type WriteHook = {
	readonly handlers: { beforeTool(call: object, api: object, context: object): Promise<GateDecision> };
};

/** What the gate answers a `write` of `call` when a person was asked about `asked`, its request's signal as `state`. */
async function gateAnswer(name: string, call: unknown, asked: unknown, state: object | undefined) {
	// The registration's own type hides its handlers; the case plays Durable, which reads them.
	const { handlers } = approveGraphWrites() as unknown as WriteHook;
	const api = {
		memo: async () => ({ request: "r", call: graphCallText(asked) }),
		readSignal: async () => state,
	};
	return handlers.beforeTool({ name, id: "1", arguments: { call } }, api, { value: () => undefined });
}

/** The same, the request settled as `value`. */
function gate(name: string, call: unknown, asked: unknown, value: object) {
	return gateAnswer(name, call, asked, { kind: "value", value });
}

describe("approveGraphWrites", () => {
	it("runs a call a person said yes to, and no other", async () => {
		const yes = { status: "resolved", result: { allow: true } };
		assert.equal(await gate(WRITE_TOOL, CALL, CALL, yes), undefined);
		const changed = await gate(WRITE_TOOL, { ...CALL, path: "/me/messages/1" }, CALL, yes);
		assert.match(changed?.block ?? "", /changed/);
	});

	it("refuses a no, a declined and an expired one", async () => {
		for (const value of [
			{ status: "resolved", result: { allow: false } },
			{ status: "declined" },
			{ status: "expired" },
		]) {
			assert.ok((await gate(WRITE_TOOL, CALL, CALL, value))?.block, value.status);
		}
	});

	it("leaves reads alone, and shows a person the whole call", async () => {
		assert.equal(await gate("michalvavra__microsoft_365__connection__read", CALL, CALL, {}), undefined);
		assert.match(graphCallText(CALL), /^POST \/me\/sendMail\n[\s\S]*"subject": "Hi"/);
	});

	it("never shows a person less than what would run", async () => {
		const long = await gate(WRITE_TOOL, { ...CALL, body: "x".repeat(30_000) }, CALL, {});
		assert.match(long?.block ?? "", /too long/);
	});

	it("waits on the request already asked while its plugin reloads", async () => {
		// Outside a session nothing can be raised, as while the request's type is away.
		const answer = await gateAnswer(WRITE_TOOL, CALL, CALL, undefined);
		assert.equal(answer?.block, undefined);
		assert.equal(answer?.sleep?.signals.length, 1);
	});
});
