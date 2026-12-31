// The usage-credit guard: off unless a person allows credits, and errors Pi never retries. Pure; a charged turn is in
// `turn-outcome.test.ts`, and one through a process in `claude-process-pool.process.ts`.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type AssistantMessage, isRetryableAssistantError } from "@earendil-works/pi-ai";
import { CLAUDE_USAGE_CREDITS_ENV, describeUsageCreditsRejection, usageCreditsAllowed } from "../claude-billing.ts";
import { describeTurnError } from "../turn-outcome.ts";

describe("the usage-credit guard", () => {
	it("rewrites usage-credit rejections into errors Pi doesn't retry", () => {
		for (const upstream of [
			"Claude Code API error: API Error: 400 Third-party apps now draw from your extra usage, not your plan limits.",
			"Incomplete Claude Code upstream response (status 400, upstream said: You're out of extra usage. Add more at claude.ai/settings/usage and keep going.)",
		]) {
			const message = describeTurnError(new Error(upstream));
			assert.match(message, /^Claude Code billing:/u);
			assert.ok(message.endsWith(upstream));
			// Even with transient-looking text attached, a request routed to usage credits must never be sent again.
			const failed = { role: "assistant", stopReason: "error", errorMessage: `${message} 429 overloaded` };
			assert.equal(isRetryableAssistantError(failed as AssistantMessage), false);
		}
		assert.equal(describeUsageCreditsRejection("Claude Code API error: overloaded"), undefined);
	});

	it("allows usage credits only when a person says so", () => {
		assert.equal(CLAUDE_USAGE_CREDITS_ENV, "PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS");
		assert.equal(usageCreditsAllowed({}), false);
		for (const off of ["0", "false"]) assert.equal(usageCreditsAllowed({ [CLAUDE_USAGE_CREDITS_ENV]: off }), false);
		assert.equal(usageCreditsAllowed({ [CLAUDE_USAGE_CREDITS_ENV]: "1" }), true);
	});
});
