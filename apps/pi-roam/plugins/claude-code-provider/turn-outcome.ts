// What a finished turn came to: an answer, or an error Pi can act on. Pure. Claude Code's own retries are off, so Pi's
// retry logic is the only one left, and it reads the error's words: a failure that may pass says "connection lost",
// "stream ended before message_stop" or "server error", one that costs money says "billing". Change no wording here
// without checking pi-ai's `isRetryableAssistantError`.

import { type ClaudeRateLimit, describeUsageCreditsRejection, usageCreditsChargeError } from "./claude-billing.ts";
import { redactedEnd, redactedErrorText, redactedStart } from "../../shared/secret-redaction.ts";
import type { NativeMessage, NativeResult, NativeUsage } from "./native-protocol.ts";

/** What became of the turn's request to Anthropic. */
export type RelayedAnswer =
	/** Claude Code sent none through the relay: its own output is the answer. */
	| { readonly kind: "unused" }
	| {
			readonly kind: "used";
			readonly status: number | undefined;
			readonly message: NativeMessage | undefined;
			/** The stream ended as a whole answer does. */
			readonly complete: boolean;
			/** The type of an error within a successful stream. */
			readonly errorType: string | undefined;
			readonly errorText: string;
			readonly failure: string | undefined;
			readonly upstreamFailed: boolean;
			/** How many further requests of Claude Code's were refused. */
			readonly denied: number;
	  };

/** A turn, once Claude Code ended it. */
export type FinishedTurn = {
	readonly relayed: RelayedAnswer;
	/** The last answer Claude Code printed. */
	readonly printed: NativeMessage | undefined;
	/** Claude Code printed the end of an answer. */
	readonly sawMessageStop: boolean;
	/** The text of an error Claude Code printed as an answer. */
	readonly nativeError: string | undefined;
	readonly result: NativeResult;
	readonly stderr: string;
	readonly rateLimit: ClaudeRateLimit | undefined;
	readonly usageCreditsAllowed: boolean;
};

/** What a turn came to. */
type TurnOutcome =
	| { readonly kind: "answered"; readonly message: NativeMessage; readonly usage: NativeUsage }
	| { readonly kind: "failed"; readonly error: Error };

/** What `turn` came to. */
export function turnOutcomeOf(turn: FinishedTurn): TurnOutcome {
	const { relayed, nativeError, result, stderr, rateLimit } = turn;
	const problem = relayed.kind === "used" ? relayedProblem(relayed) : undefined;
	if (problem !== undefined) return failed(problem);
	const message = relayed.kind === "used" ? relayed.message : turn.printed;
	// Claude Code prints an error as an answer, which isn't taken for one: its text says more than "incomplete".
	if (message === undefined && nativeError) return failed(`Claude Code API error: ${nativeError}`);
	if (message === undefined || (relayed.kind === "unused" && !turn.sawMessageStop)) {
		const said = redactedEnd(stderr.trim(), 500);
		return failed(
			`Incomplete Claude Code response: assistant, message_stop and one result required${said ? ` (${said})` : ""}`,
		);
	}
	// After a refused retry, a refusal or an answer cut off at a limit, Claude Code reports an error of its own about an
	// answer that is whole.
	const isCutOff = message.stop_reason === "max_tokens" || message.stop_reason === "model_context_window_exceeded";
	const answerStands =
		(relayed.kind === "used" && (relayed.denied > 0 || isCutOff)) || message.stop_reason === "refusal";
	if (nativeError && !answerStands) return failed(`Claude Code API error: ${nativeError}`);
	// A tool call always hits the limit of one turn: that is where Pi takes over.
	const calledTool = message.content.some(({ type }) => type === "tool_use");
	const atToolBoundary = calledTool && result.subtype === "error_max_turns";
	if (!atToolBoundary && !answerStands && (result.is_error || result.subtype !== "success")) {
		return failed(`Claude Code request failed: ${result.subtype ?? "unknown result"}`);
	}
	const usage = message.usage ?? result.usage;
	if (typeof usage?.input_tokens !== "number" || typeof usage.output_tokens !== "number") {
		return failed("Claude Code response did not include complete token usage");
	}
	// This answer is charged already; failing it keeps the agent loop from sending more.
	if (rateLimit?.isUsingOverage === true && !turn.usageCreditsAllowed) {
		return { kind: "failed", error: usageCreditsChargeError(rateLimit) };
	}
	return { kind: "answered", message, usage };
}

const failed = (message: string): TurnOutcome => ({ kind: "failed", error: new Error(message) });

/** Anthropic's error types that stand for HTTP 500 and 529: within a 200 stream they are as passing as those. */
const SERVER_ERROR_TYPES: ReadonlySet<string | undefined> = new Set(["api_error", "overloaded_error"]);

/** Why the answer that came through the relay can't be used; `undefined` when it can. */
function relayedProblem(relayed: Extract<RelayedAnswer, { kind: "used" }>): string | undefined {
	const { status, complete, message, errorType, errorText, failure, upstreamFailed, denied } = relayed;
	if (status === 200 && complete && message !== undefined) return undefined;
	const detail = [
		`status ${status ?? "unknown"}`,
		`capture ${complete ? "complete" : "incomplete"}`,
		...(failure ? [`relay failure ${failure}`] : []),
		...(denied > 0 ? [`native retries denied ${denied}`] : []),
		...(errorText ? [`upstream said: ${redactedStart(errorText, 500)}`] : []),
	].join(", ");
	// Without a word from Anthropic, the stream just broke off.
	if (status === 200 && !complete && !errorText) {
		return `Claude Code upstream stream ended before message_stop (${detail})`;
	}
	if (status === undefined && upstreamFailed) {
		return `Claude Code upstream connection lost before a response (${detail})`;
	}
	// Such as 529 (overloaded), which may come without a body.
	if ((status !== undefined && status >= 500) || SERVER_ERROR_TYPES.has(errorType)) {
		return `Claude Code upstream server error (${detail})`;
	}
	// Too many bytes, as by many images. pi-ai knows it by Anthropic's name for it, which the text may lack.
	if (status === 413) return `Claude Code upstream refused the request: request_too_large (${detail})`;
	return `Incomplete Claude Code upstream response (${detail})`;
}

/**
 * An error's text as a session stores it: without secrets, usage credit refusals explained, a full context or a
 * request too large named as pi-ai knows it, which makes Pi compact the conversation. The words added stand first, where
 * no redaction reaches them.
 */
export function describeTurnError(error: unknown): string {
	const message = redactedErrorText(error);
	const usageCredits = describeUsageCreditsRejection(message);
	if (usageCredits !== undefined) return usageCredits;
	if (
		/prompt is too long|context(?:_| )length|context window exceeded|too many input tokens|request_too_large/iu.test(
			message,
		)
	) {
		return `context_length_exceeded: ${message}`;
	}
	return message;
}
