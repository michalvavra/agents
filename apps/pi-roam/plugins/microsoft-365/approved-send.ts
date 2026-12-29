// Sending what a person approved: the server reads their answer from the request itself, so nothing a caller says stands
// in for it, and one approval is one attempt: whatever came of it, the next mail needs a person again.

import { checkValue, type Ctx, type PiRoamPrincipal, type RequestId, until } from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf } from "@earendil-works/pi-roam/v1/server";
import { SendAnswer, type Sent } from "./contract.ts";
import type { MailDrafts } from "./mail-drafts.ts";

/** Sends the mail that request `approval` was answered with, through `drafts`. */
export type ApprovedSend = (approval: RequestId, drafts: MailDrafts, ctx: Ctx<PiRoamPrincipal>) => Promise<Sent>;

/** One `ApprovedSend` for all connections, which remembers the approvals it used for as long as it lives. */
export function createApprovedSend(): ApprovedSend {
	// Never taken out again, a failed one neither: a send Microsoft didn't answer may have gone.
	const used = new Set<RequestId>();
	return async (approval, drafts, ctx) => {
		const { outcome } = await ctx.get(RequestOutcomeOf, { request: approval });
		const settled = await until(outcome, () => true, ctx);
		if (settled.kind !== "resolved" || checkValue(SendAnswer, settled.result) !== undefined) {
			throw new Error("No person approved sending this mail.");
		}
		// Nothing waits between the look and the mark: of two calls side by side, one gets through.
		if (used.has(approval)) {
			throw new Error("This approval was used already. Check Sent Items, and ask again if the mail isn't there.");
		}
		used.add(approval);
		// `checkValue` just above found it to be one.
		return drafts.sendApprovedDraft(settled.result as SendAnswer);
	};
}
