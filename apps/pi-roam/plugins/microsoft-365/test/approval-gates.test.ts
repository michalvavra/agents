// The gates on the tools a person approves. A yes to that same call runs an agent's change, anything else refuses it: a
// request is raised only on a live session, so each of these cases starts with one already asked.
// What the gates keep of a call that waits for a person is in literal names and shapes: calls wait across an update of the
// plugin, and one whose memo is not found asks the person again or loses their answer. The worker's host is a stand-in
// that takes the request.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { withChordHost } from "@earendil-works/pi-roam/v1/worker";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { approveGraphWrites, approveMailSends, graphCallText } from "../approval-gates.ts";
import { Microsoft365Kind, type SendPreview } from "../contract.ts";

const WRITE_TOOL = "michalvavra__microsoft_365__connection__write";
const SEND_TOOL = "michalvavra__microsoft_365__connection__send_draft";
const SESSION = ids.session("s1");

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

const PREVIEW: SendPreview = {
	draft: "d",
	account: "ann@example.com",
	digest: "x",
	from: "ann@example.com",
	replyTo: [],
	to: ["petr@example.com"],
	cc: [],
	bcc: [],
	subject: "Offer",
	text: "Hello",
	plain: true,
	quote: "",
	quoteCut: false,
	attachments: [],
	link: "",
};

type GateHook = {
	readonly handlers: { beforeTool(call: object, api: object, context: object): Promise<unknown> };
};

/** Runs `hook` on a call of `tool`, the memos in `memos` and the request settled as `settled` (`undefined`: waiting). */
async function passGate(hook: unknown, tool: string, args: object, memos: Map<string, unknown>, settled?: object) {
	const raised: unknown[] = [];
	const ctx = {
		principal: { kind: "worker", session: SESSION },
		get: async (type: unknown) =>
			type === Microsoft365Kind.contract
				? { granted: new Set(["graphWrite"]), previewDraft: async () => PREVIEW }
				: {
						raise: async ({ type: name, input }: { readonly type: string; readonly input: unknown }) => {
							raised.push([name, input]);
							return { request: "r", status: "open" };
						},
					},
	};
	const host = { root: (work: (given: typeof ctx) => unknown) => work(ctx) };
	// Of a host the gates use only `root`, with a context that holds what they ask for.
	const context = withChordHost(host as unknown as Parameters<typeof withChordHost>[0], BACKGROUND_CONTEXT);
	const api = {
		conversationId: "c",
		taskId: "t",
		memo: async (name: string, ...rest: unknown[]) => {
			if (rest.length > 1) memos.set(name, rest[0]);
			return memos.get(name);
		},
		readSignal: async (_signal: unknown, request: string) => {
			assert.equal(request, "r");
			return settled === undefined ? undefined : { kind: "value", value: settled };
		},
	};
	// The registration's own type hides its handlers; the case plays Durable, which reads them.
	const answer = await (hook as GateHook).handlers.beforeTool({ name: tool, id: "1", arguments: args }, api, context);
	return { answer, raised };
}

describe("the write gate's memo", () => {
	const ARGS = { call: { method: "DELETE", path: "/me/events/1" } };
	const MEMO = ["michalvavra.microsoft-365.asked", { request: "r", call: "DELETE /me/events/1" }] as const;

	it("is kept once the person was asked", async () => {
		const memos = new Map<string, unknown>();
		const { raised } = await passGate(approveGraphWrites(), WRITE_TOOL, ARGS, memos);
		assert.deepEqual(raised, [["michalvavra.microsoft-365.write", { call: "DELETE /me/events/1" }]]);
		assert.deepEqual([...memos], [MEMO]);
	});

	it("lets the call an earlier version asked about run", async () => {
		const yes = { status: "resolved", result: { allow: true } };
		const passed = await passGate(approveGraphWrites(), WRITE_TOOL, ARGS, new Map([MEMO]), yes);
		assert.deepEqual(passed, { answer: undefined, raised: [] });
	});
});

describe("the send gate's memo", () => {
	const ARGS = { connection: ids.thing("m1", Microsoft365Kind), draft: "d" };
	const MEMO = ["michalvavra.microsoft-365.send-asked", { request: "r", preview: PREVIEW }] as const;

	it("is kept once the person was asked", async () => {
		const memos = new Map<string, unknown>();
		const { raised } = await passGate(approveMailSends(SESSION), SEND_TOOL, ARGS, memos);
		assert.deepEqual(raised, [["michalvavra.microsoft-365.send", PREVIEW]]);
		assert.deepEqual([...memos], [MEMO]);
	});

	it("lets the call an earlier version asked about run", async () => {
		const sent = { status: "resolved", result: {} };
		const passed = await passGate(approveMailSends(SESSION), SEND_TOOL, ARGS, new Map([MEMO]), sent);
		assert.deepEqual(passed, { answer: { arguments: { ...ARGS, approval: "r" } }, raised: [] });
	});
});
