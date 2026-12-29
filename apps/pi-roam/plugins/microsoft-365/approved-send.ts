// Sending what a person approved: the server reads their answer from the request itself, so nothing a caller says stands
// in for it, and an approval being sent is not sent a second time beside it.

import { checkValue, type Ctx, type PiRoamPrincipal, type RequestId, until } from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf } from "@earendil-works/pi-roam/v1/server";
import { SendAnswer, type Sent } from "./contract.ts";
import type { MailDrafts } from "./mail-drafts.ts";

/** Sends the mail that request `approval` was answered with, through `drafts`. */
export type ApprovedSend = (approval: RequestId, drafts: MailDrafts, ctx: Ctx<PiRoamPrincipal>) => Promise<Sent>;

/** One `ApprovedSend` for all connections: it knows the approvals being sent now. */
export function createApprovedSend(): ApprovedSend {
	const sending = new Set<RequestId>();
	return async (approval, drafts, ctx) => {
		const { outcome } = await ctx.get(RequestOutcomeOf, { request: approval });
		const settled = await until(outcome, () => true, ctx);
		if (settled.kind !== "resolved" || checkValue(SendAnswer, settled.result) !== undefined) {
			throw new Error("No person approved sending this mail.");
		}
		if (sending.has(approval)) throw new Error("This mail is being sent already.");
		sending.add(approval);
		try {
			// `checkValue` just above found it to be one.
			return await drafts.sendApprovedDraft(settled.result as SendAnswer);
		} finally {
			sending.delete(approval);
		}
	};
}
