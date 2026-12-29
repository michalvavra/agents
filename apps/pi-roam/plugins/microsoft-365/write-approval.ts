// The approval of `write`: a person sees the whole call, and it runs only on their yes to that same call.

import { agentTool, type JsonValue } from "@earendil-works/pi-roam/v1";
import type { RequestSettledValue } from "@earendil-works/pi-roam/v1/worker";
import { type ApprovalGate, approvalHook, refusalWords } from "./approval-gate.ts";
import { Microsoft365Kind, WriteApproval } from "./contract.ts";
import { APPROVAL_CHARS_MAX } from "./own.ts";
import { microsoft365Plugin } from "./plugin.ts";

/** The write tool's installed name: what its gate matches. */
export const WRITE_TOOL = agentTool(Microsoft365Kind.name, "write");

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
