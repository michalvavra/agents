// What a finished turn comes to, as a table: the error's whole text, and whether Pi retries it. The words are what Pi's
// retry logic reads, so they are asserted as they are. Pure.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type AssistantMessage, isContextOverflow, isRetryableAssistantError } from "@earendil-works/pi-ai";
import type { NativeMessage, NativeResult } from "../native-protocol.ts";
import { describeTurnError, type FinishedTurn, type RelayedAnswer, turnOutcomeOf } from "../turn-outcome.ts";
import { LEAKED_SECRET } from "./claude-fixture.ts";

const USAGE = { input_tokens: 3, output_tokens: 1 };
const SUCCESS: NativeResult = { type: "result", subtype: "success", is_error: false };
const FAILURE: NativeResult = { type: "result", subtype: "error_during_execution", is_error: true };
const MAX_TURNS: NativeResult = { type: "result", subtype: "error_max_turns", is_error: true };
const ANSWER: NativeMessage = {
	role: "assistant",
	content: [{ type: "text", text: "ok" }],
	stop_reason: "end_turn",
	usage: USAGE,
};
const TOOL_CALL: NativeMessage = {
	...ANSWER,
	content: [{ type: "tool_use", id: "t1", name: "mcp__pi__read", input: {} }],
	stop_reason: "tool_use",
};
const OVERAGE = { status: "allowed_warning", rateLimitType: "five_hour", isUsingOverage: true };

const turn = (change: Partial<FinishedTurn>): FinishedTurn => ({
	relayed: { kind: "unused" },
	printed: ANSWER,
	sawMessageStop: true,
	nativeError: undefined,
	result: SUCCESS,
	stderr: "",
	rateLimit: undefined,
	usageCreditsAllowed: false,
	...change,
});

type UsedRelay = Extract<RelayedAnswer, { kind: "used" }>;

const relayed = (change: Partial<UsedRelay>): RelayedAnswer => ({
	kind: "used",
	status: 200,
	message: ANSWER,
	complete: true,
	errorType: undefined,
	errorText: "",
	failure: undefined,
	upstreamFailed: false,
	denied: 0,
	...change,
});

const cutOff = { complete: false, message: undefined };

describe("a finished turn", () => {
	for (const [rule, given, message] of [
		["is the answer Claude Code printed", turn({}), ANSWER],
		[
			"is the relayed answer over the printed one",
			turn({ relayed: relayed({ message: TOOL_CALL }), result: MAX_TURNS }),
			TOOL_CALL,
		],
		["is a tool call at the limit of one turn", turn({ printed: TOOL_CALL, result: MAX_TURNS }), TOOL_CALL],
		[
			"is the whole answer when Claude Code failed at a refused retry",
			turn({ relayed: relayed({ denied: 1 }), nativeError: "retry refused", result: FAILURE }),
			ANSWER,
		],
		[
			"is an answer cut off at the output limit, which Claude Code reports as an error",
			turn({
				relayed: relayed({ message: { ...TOOL_CALL, stop_reason: "max_tokens" } }),
				nativeError: "Claude's response exceeded the output token maximum",
				result: FAILURE,
			}),
			{ ...TOOL_CALL, stop_reason: "max_tokens" },
		],
		[
			"is a refusal, which Claude Code reports as an error",
			turn({ printed: { ...ANSWER, stop_reason: "refusal" }, nativeError: "refused", result: FAILURE }),
			{ ...ANSWER, stop_reason: "refusal" },
		],
		[
			"is an answer charged to usage credits a person allowed",
			turn({ rateLimit: OVERAGE, usageCreditsAllowed: true }),
			ANSWER,
		],
	] as const) {
		it(rule, () => assert.deepEqual(turnOutcomeOf(given), { kind: "answered", message, usage: USAGE }));
	}

	for (const [rule, given, message, retried] of [
		[
			"fails for a stream that broke off",
			turn({ relayed: relayed({ ...cutOff, failure: "Error: aborted", denied: 1 }), result: FAILURE }),
			"Claude Code upstream stream ended before message_stop (status 200, capture incomplete, relay failure Error: aborted, native retries denied 1)",
			true,
		],
		[
			"fails for a connection lost before a response",
			turn({
				relayed: relayed({ ...cutOff, status: undefined, upstreamFailed: true, failure: "Error: socket hang up" }),
			}),
			"Claude Code upstream connection lost before a response (status unknown, capture incomplete, relay failure Error: socket hang up)",
			true,
		],
		[
			"fails for an overloaded server without a body",
			turn({ relayed: relayed({ ...cutOff, status: 529 }) }),
			"Claude Code upstream server error (status 529, capture incomplete)",
			true,
		],
		[
			"fails for a server error within a stream",
			turn({ relayed: relayed({ ...cutOff, errorType: "api_error", errorText: "api_error: Try later" }) }),
			"Claude Code upstream server error (status 200, capture incomplete, upstream said: api_error: Try later)",
			true,
		],
		[
			"fails for good for a request Anthropic refused",
			turn({ relayed: relayed({ ...cutOff, status: 400, errorText: "bad request" }) }),
			"Incomplete Claude Code upstream response (status 400, capture incomplete, upstream said: bad request)",
			false,
		],
		[
			"fails for good for another error within a stream",
			turn({
				relayed: relayed({
					...cutOff,
					errorType: "invalid_request_error",
					errorText: "invalid_request_error: bad request",
				}),
			}),
			"Incomplete Claude Code upstream response (status 200, capture incomplete, upstream said: invalid_request_error: bad request)",
			false,
		],
		[
			"fails with the text of an error printed as an answer",
			turn({ printed: undefined, nativeError: "Usage limit" }),
			"Claude Code API error: Usage limit",
			false,
		],
		[
			"fails without an answer's end, with what Claude Code said last",
			turn({ sawMessageStop: false, stderr: "boom\n" }),
			"Incomplete Claude Code response: assistant, message_stop and one result required (boom)",
			false,
		],
		[
			"fails with Claude Code's own failure",
			turn({ result: FAILURE }),
			"Claude Code request failed: error_during_execution",
			false,
		],
		[
			"fails for one that hit the limit without a tool call",
			turn({ result: MAX_TURNS }),
			"Claude Code request failed: error_max_turns",
			false,
		],
		[
			"fails without token counts",
			turn({ printed: { ...ANSWER, usage: undefined } }),
			"Claude Code response did not include complete token usage",
			false,
		],
		[
			"fails, never to be retried, when it was charged to usage credits",
			turn({ rateLimit: OVERAGE }),
			"Claude Code billing: this request was charged to Claude usage credits instead of your plan limits " +
				"(rate limit status allowed_warning, five_hour). Pi stopped so further requests are not charged. To stay on " +
				"plan limits only, turn off usage credits at claude.ai/settings/usage. To allow usage credits, set " +
				"PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS=1.",
			false,
		],
	] as const) {
		it(rule, () => {
			const outcome = turnOutcomeOf(given);
			assert.equal(outcome.kind === "failed" && outcome.error.message, message);
			const failed = { role: "assistant", stopReason: "error", errorMessage: message } as AssistantMessage;
			assert.equal(isRetryableAssistantError(failed), retried);
		});
	}

	it("stores no secret of any error, and is retried or not as without one", () => {
		const secret = `x-api-key: ${LEAKED_SECRET}`;
		const filler = "x ".repeat(230);
		for (const [given, retried] of [
			[turn({ relayed: relayed({ ...cutOff, status: 529, errorText: `${filler}${secret}` }) }), true],
			[turn({ relayed: relayed({ ...cutOff, status: undefined, upstreamFailed: true, failure: secret }) }), true],
			[turn({ relayed: relayed({ ...cutOff, status: 400, errorText: `${filler}${secret}` }) }), false],
			// Cut first, this one would be too short to know it by.
			[
				turn({
					relayed: relayed({ ...cutOff, status: 400, errorText: `${"x ".repeat(245)}ya29.${"s3cr3t".repeat(9)}` }),
				}),
				false,
			],
			[turn({ printed: undefined, nativeError: `${secret} overloaded` }), true],
			[turn({ sawMessageStop: false, stderr: `${secret} ${filler}` }), false],
			[turn({ printed: undefined, nativeError: `${secret} is out of extra usage, 429 overloaded` }), false],
		] as const) {
			const outcome = turnOutcomeOf(given);
			assert.equal(outcome.kind, "failed");
			const errorMessage = describeTurnError(outcome.kind === "failed" ? outcome.error : undefined);
			assert.doesNotMatch(errorMessage, /s3cr|sk-ant/u);
			const failed = { role: "assistant", stopReason: "error", errorMessage } as AssistantMessage;
			assert.equal(isRetryableAssistantError(failed), retried, errorMessage);
		}
	});

	it("makes Pi compact the conversation for a request too large, whatever Anthropic or a proxy says", () => {
		const said = "request_too_large: Request exceeds the maximum size";
		for (const given of [
			relayed({ ...cutOff, status: 413, errorText: "Request exceeds the maximum size" }),
			relayed({ ...cutOff, status: 413 }),
			relayed({ ...cutOff, errorType: "request_too_large", errorText: said }),
		]) {
			const outcome = turnOutcomeOf(turn({ relayed: given, result: FAILURE }));
			assert.equal(outcome.kind, "failed");
			const errorMessage = describeTurnError(outcome.kind === "failed" ? outcome.error : undefined);
			const failed = { role: "assistant", stopReason: "error", errorMessage } as AssistantMessage;
			assert.equal(isContextOverflow(failed), true, errorMessage);
			assert.equal(isRetryableAssistantError(failed), false, errorMessage);
		}
	});

	it("names a full context as pi-ai knows it, and leaves other errors as they are", () => {
		assert.equal(
			describeTurnError(new Error("prompt is too long: 9 tokens")),
			"context_length_exceeded: prompt is too long: 9 tokens",
		);
		assert.equal(describeTurnError("socket hang up"), "socket hang up");
	});
});
