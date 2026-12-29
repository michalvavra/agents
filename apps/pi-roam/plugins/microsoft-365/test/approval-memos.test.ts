// What the gates keep of a call that waits for a person, in literal names and shapes: calls wait across an update of the
// plugin, and one whose memo is not found asks the person again or loses their answer. The worker's host is a stand-in
// that takes the request.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { withChordHost } from "@earendil-works/pi-roam/v1/worker";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { Microsoft365Kind, type SendPreview } from "../contract.ts";
import { approveMailSends } from "../send-approval.ts";
import { approveGraphWrites } from "../write-approval.ts";

const WRITE_TOOL = "michalvavra__microsoft_365__connection__write";
const SEND_TOOL = "michalvavra__microsoft_365__connection__send_draft";
const SESSION = ids.session("s1");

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
