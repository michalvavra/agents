// The gate on a tool a person has to approve: it asks them once, parks the call until they answered, and lets it run or
// refuses it as they said. What it asked about is kept with the call (Durable's memo), so a restart or a reload while it
// waits asks nobody a second time.

import type { JsonObject, RequestId } from "@earendil-works/pi-roam/v1";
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

/** A hook's context, as Durable gives it. */
type HookContext = Parameters<typeof withRequestInvocation>[1];

/** What the gate asks a person about, or why it asks nobody. */
export type ApprovalSubject<S> =
	| { readonly kind: "ask"; readonly subject: S }
	| { readonly kind: "refuse"; readonly why: string };

/** What a person's answer does to the call: it runs, with `arguments` in place of its own where given, or it doesn't. */
export type ApprovalVerdict =
	| { readonly kind: "run"; readonly arguments?: JsonObject }
	| { readonly kind: "refuse"; readonly why: string };

/** One gated tool: which, what a person is asked, and what their answer means. */
export type ApprovalGate<S extends JsonObject, I> = {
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
export function approvalHook<S extends JsonObject, I>(gate: ApprovalGate<S, I>) {
	return hook(ToolTask, {
		beforeTool: (call, api, context) => (call.name === gate.tool ? gateCall(gate, call, api, context) : undefined),
	});
}

/** Why a request that settled without a yes stops the call. */
export function refusalWords({ status }: Pick<RequestSettledValue, "status">): string {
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
