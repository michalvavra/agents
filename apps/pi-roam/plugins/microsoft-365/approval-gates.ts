// The gates on the tools a person has to approve. A gate asks them once, parks the call until they answered, and lets it
// run or refuses it as they said. What it asked about is kept with the call (Durable's memo), so a restart or a reload
// while it waits asks nobody a second time.
// `send_draft`: a person sees the draft, may edit it, and sends or declines it. The call gets only the request they
// answered: the server reads the answer itself (`approved-send.ts`).
// `write`: a person sees the whole call, and it runs only on their yes to that same call.

import { agentTool, type JsonObject, type JsonValue, type RequestId, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	type HookApi,
	hook,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	type ToolHookCall,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { callConnection } from "./connection-call.ts";
import { type Microsoft365Id, Microsoft365Kind, SendApproval, type SendPreview, WriteApproval } from "./contract.ts";
import { APPROVAL_CHARS_MAX } from "./own.ts";
import { microsoft365Plugin } from "./plugin.ts";

/** The send tool's installed name: what its gate matches. */
const SEND_TOOL = agentTool(Microsoft365Kind.name, "send-draft");

/** The gate on `send_draft` for the agents of `session`: no mail goes before a person sent it. */
export function approveMailSends(session: SessionId) {
	const gate: ApprovalGate<{ readonly preview: SendPreview }, SendPreview> = {
		tool: SEND_TOOL,
		memo: microsoft365Plugin.id("send-asked"),
		request: SendApproval,
		why: "The agent wants to send this email.",
		subjectOf: async (tool, asked, context) => {
			// Shown as it was first read: a draft changed since has another digest, and the server refuses it.
			if (asked !== undefined) return { kind: "ask", subject: { preview: asked.preview } };
			// Checked against the tool's parameters before its gates run.
			const { connection, draft, account } = tool.arguments as {
				connection?: Microsoft365Id;
				draft: string;
				account?: string;
			};
			const preview = await callConnection(
				session,
				connection,
				"graphWrite",
				(outlook, ctx) => outlook.previewDraft({ draft, ...(account === undefined ? {} : { account }) }, ctx),
				context,
			);
			return { kind: "ask", subject: { preview } };
		},
		inputOf: ({ preview }) => preview,
		// Over whatever `approval` the agent gave itself.
		verdictOf: (settled, tool, request) =>
			settled.status === "resolved"
				? { kind: "run", arguments: { ...tool.arguments, approval: request } }
				: { kind: "refuse", why: refusalWords(settled) },
	};
	return approvalHook(gate);
}

/** The write tool's installed name: what its gate matches. */
const WRITE_TOOL = agentTool(Microsoft365Kind.name, "write");

const WRITE_GATE: ApprovalGate<{ readonly call: string }, { readonly call: string }> = {
	tool: WRITE_TOOL,
	memo: microsoft365Plugin.id("asked"),
	request: WriteApproval,
	why: "The agent wants to send or change something in Microsoft 365.",
	subjectOf: (tool, asked) => {
		const call = graphCallText(tool.arguments.call);
		if (call.length > APPROVAL_CHARS_MAX) {
			return { kind: "refuse", why: `This call is too long to show a person whole (${call.length} characters).` };
		}
		if (asked !== undefined && asked.call !== call) {
			return { kind: "refuse", why: "The call changed after a person was asked about it." };
		}
		return { kind: "ask", subject: { call } };
	},
	inputOf: ({ call }) => ({ call }),
	verdictOf: (settled) => (isAllowed(settled) ? { kind: "run" } : { kind: "refuse", why: refusalWords(settled) }),
};

/** The gate on `write`: nothing changes at Microsoft before a person said yes to it. */
export function approveGraphWrites() {
	return approvalHook(WRITE_GATE);
}

/** A call as the person reads it: all of it, the method and path first. */
export function graphCallText(call: unknown): string {
	// Any object's fields; what each holds is only written out.
	const { method, path, ...rest } = (typeof call === "object" && call !== null ? call : {}) as Record<string, unknown>;
	const more = Object.keys(rest).length === 0 ? "" : `\n${JSON.stringify(rest, null, 2)}`;
	return `${String(method)} ${String(path)}${more}`;
}

function isAllowed({ status, result }: RequestSettledValue): boolean {
	return status === "resolved" && isYes(result);
}

function isYes(result: JsonValue | undefined): boolean {
	return typeof result === "object" && result !== null && "allow" in result && result.allow === true;
}

/** A hook's context, as Durable gives it. */
type HookContext = Parameters<typeof withRequestInvocation>[1];

/** What the gate asks a person about, or why it asks nobody. */
type ApprovalSubject<S> =
	| { readonly kind: "ask"; readonly subject: S }
	| { readonly kind: "refuse"; readonly why: string };

/** What a person's answer does to the call: it runs, with `arguments` in place of its own where given, or it doesn't. */
type ApprovalVerdict =
	| { readonly kind: "run"; readonly arguments?: JsonObject }
	| { readonly kind: "refuse"; readonly why: string };

/** One gated tool: which, what a person is asked, and what their answer means. */
type ApprovalGate<S extends JsonObject, I> = {
	/** The tool's installed name. */
	readonly tool: string;
	/** The memo's name. The memo is `{ request, ...subject }`: changing either loses the calls waiting now. */
	readonly memo: string;
	readonly request: Parameters<typeof raiseAsAgents<I>>[0];
	/** Why the agent asks, as the person reads it. */
	readonly why: string;
	/** What to ask about, from the call and what was asked about before (`undefined`: nobody was asked yet). */
	readonly subjectOf: (
		call: ToolHookCall,
		asked: S | undefined,
		context: HookContext,
	) => ApprovalSubject<S> | Promise<ApprovalSubject<S>>;
	/** The request's input for `subject`. */
	readonly inputOf: (subject: S) => Parameters<typeof raiseAsAgents<I>>[1]["input"];
	/** What the settled `request` means for the call. */
	readonly verdictOf: (settled: RequestSettledValue, call: ToolHookCall, request: RequestId) => ApprovalVerdict;
};

/** The hook that gates `gate.tool`; it leaves every other tool alone. */
function approvalHook<S extends JsonObject, I>(gate: ApprovalGate<S, I>) {
	return hook(ToolTask, {
		beforeTool: (call, api, context) => (call.name === gate.tool ? gateCall(gate, call, api, context) : undefined),
	});
}

/** Why a request that settled without a yes stops the call. */
function refusalWords({ status }: Pick<RequestSettledValue, "status">): string {
	if (status === "expired") return "Nobody approved this in time.";
	if (status === "closed") return "The approval request was closed.";
	return "A person declined this.";
}

/** One pass over the call; Durable makes another at every wake and every reload. */
async function gateCall<S extends JsonObject, I>(
	gate: ApprovalGate<S, I>,
	call: ToolHookCall,
	api: HookApi,
	context: HookContext,
) {
	const asked = await api.memo<S & { readonly request: RequestId }>(gate.memo, context);
	const about = await gate.subjectOf(call, asked, context);
	if (about.kind === "refuse") return { block: about.why };
	if (asked !== undefined) {
		const settled = await api.readSignal(RequestSettled, asked.request, context);
		if (settled?.kind === "value") {
			const verdict = gate.verdictOf(settled.value, call, asked.request);
			if (verdict.kind === "refuse") return { block: verdict.why };
			return verdict.arguments === undefined ? undefined : { arguments: verdict.arguments };
		}
	}
	const invocation = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
	let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
	try {
		// The same invocation gives the same request: asked again, it only says how it stands.
		receipt = await raiseAsAgents(
			gate.request,
			{ input: gate.inputOf(about.subject), why: gate.why },
			withRequestInvocation(invocation, context),
		);
	} catch (error) {
		// The request's type is away while its plugin reloads: wait on the one already asked.
		if (asked === undefined) throw error;
		return sleepUntilSettled(asked.request);
	}
	if (asked === undefined) await api.memo(gate.memo, { request: receipt.request, ...about.subject }, context);
	if (receipt.status !== "open" && receipt.status !== "resolved")
		return { block: refusalWords({ status: receipt.status }) };
	return sleepUntilSettled(receipt.request);
}

function sleepUntilSettled(request: RequestId) {
	return { sleep: { signals: [RequestSettled.key(request)] } };
}
