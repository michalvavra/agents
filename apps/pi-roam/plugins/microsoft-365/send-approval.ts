// The approval of `send_draft`: a person sees the draft, may edit it, and sends or declines it. The call gets only the
// request they answered: the server reads the answer itself (`approved-send.ts`).

import { agentTool, type SessionId } from "@earendil-works/pi-roam/v1";
import { type ApprovalGate, approvalHook, refusalWords } from "./approval-gate.ts";
import { callConnection } from "./connection-call.ts";
import { type Microsoft365Id, Microsoft365Kind, SendApproval, type SendPreview } from "./contract.ts";
import { microsoft365Plugin } from "./plugin.ts";

/** The send tool's installed name: what its gate matches. */
export const SEND_TOOL = agentTool(Microsoft365Kind.name, "send-draft");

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
