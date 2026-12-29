// The guard against requests moving silently from the Claude plan's limits to pay-as-you-go usage credits (formerly
// "extra usage"). Every message made here contains "billing": Pi's retry logic reads that word as an account error it
// must not retry, so the wording is part of the guard.

import { type ClaudeEnvironment, claudeEnvFlagOn } from "./claude-environment.ts";

/** The variable that lets requests use credits. */
export const CLAUDE_USAGE_CREDITS_ENV = "PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS";

/** Claude Code's `rate_limit_event.rate_limit_info`, as far as it is used; stored whole in a turn's diagnostics. */
export type ClaudeRateLimit = {
	readonly status?: string;
	readonly rateLimitType?: string;
	/** The answer was charged to usage credits. */
	readonly isUsingOverage?: boolean;
	readonly [key: string]: unknown;
};

/** What Anthropic says when it moves a request to usage credits, or refuses it for want of them. */
const USAGE_CREDITS_REJECTION =
	/third-party apps now draw from your extra usage|out of extra usage|draws? from your usage credits/iu;

/** Whether the person allowed usage credits. */
export function usageCreditsAllowed(env: ClaudeEnvironment): boolean {
	return claudeEnvFlagOn(env[CLAUDE_USAGE_CREDITS_ENV]);
}

/** The error of a turn that was charged to usage credits. */
export function usageCreditsChargeError(limit: ClaudeRateLimit): Error {
	return new Error(
		"Claude Code billing: this request was charged to Claude usage credits instead of your plan limits " +
			`(rate limit status ${limit.status ?? "unknown"}${limit.rateLimitType ? `, ${limit.rateLimitType}` : ""}). ` +
			"Pi stopped so further requests are not charged. To stay on plan limits only, turn off usage credits at " +
			`claude.ai/settings/usage. To allow usage credits, set ${CLAUDE_USAGE_CREDITS_ENV}=1.`,
	);
}

/** Anthropic's refusal `message` with what it means and what follows; `undefined` for any other error. */
export function describeUsageCreditsRejection(message: string): string | undefined {
	if (!USAGE_CREDITS_REJECTION.test(message)) return undefined;
	return (
		"Claude Code billing: Anthropic did not accept this request on your Claude plan limits and wants to charge " +
		"it to usage credits. This happens when your plan limit is used up, or when Anthropic classifies the " +
		"request as third-party app usage. Pi will not retry it. Original error: " +
		message
	);
}
