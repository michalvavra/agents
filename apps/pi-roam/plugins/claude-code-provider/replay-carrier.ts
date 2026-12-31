// An answer's native form, kept in its diagnostics (`claude-code.native-assistant.v1`) and sent back in later turns.
// Anthropic checks the signatures of thinking blocks, so an answer must be replayed exactly as it came; Pi's own form
// of it loses fields. The carrier is used only while the answer still says what it said then. Stored in sessions: a
// new shape is a new version, and every version stays readable (`replayCarrierOf`).

import type {
	AssistantMessage,
	AssistantMessageDiagnostic,
	JsonObject,
	Message,
} from "@earendil-works/pi-roam/v1/worker";
import { nativeToolName } from "./claude-tools.ts";
import type { NativeContentBlock, NativeMessage, WireMessage } from "./native-protocol.ts";

/** The diagnostic type the carrier is stored under. */
export const REPLAY_CARRIER_DIAGNOSTIC = "claude-code.native-assistant.v1";

/** What of an answer a person or a tool acts on: a change of it makes the carrier stale. */
type AnswerProjection = {
	text: string;
	toolCalls: { id: string; name: string; input: unknown }[];
};

type ReplayCarrier = {
	message: NativeMessage;
	projection: AnswerProjection;
	/** The system messages after the first user message, for the same prefix in every request. */
	initialSystemMessages?: WireMessage[];
	/** Those right before this answer that aren't Pi's: a new date, a new effort. Not in version 1. */
	precedingSystemMessages?: WireMessage[];
};

/** The system messages of a request that aren't Pi's, which every later request has at the same places. */
export type SentSystemMessages = {
	/** After the first user message. */
	readonly initial: readonly WireMessage[];
	/** At the request's end, right before its answer. */
	readonly preceding: readonly WireMessage[];
};

/** `text` without half characters, which Anthropic's API refuses. */
export function withoutLoneSurrogates(text: string): string {
	return text.replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
}

function answerProjection(message: AssistantMessage): AnswerProjection {
	return {
		text: message.content
			.map((block) => (block.type === "text" ? block.text : ""))
			.join("")
			.trim(),
		toolCalls: message.content.flatMap((block) =>
			block.type === "toolCall" ? [{ id: block.id, name: block.name, input: structuredClone(block.arguments) }] : [],
		),
	};
}

/** The diagnostic carrying `native`, the answer Pi stores as `output`, and what its request `sent`, when it is known. */
export function replayCarrierDiagnostic(
	native: NativeMessage,
	output: AssistantMessage,
	sent: SentSystemMessages | undefined,
): AssistantMessageDiagnostic {
	const carrier = {
		version: 2,
		message: structuredClone(native),
		projection: answerProjection(output),
		...(sent && {
			initialSystemMessages: structuredClone(sent.initial),
			precedingSystemMessages: structuredClone(sent.preceding),
		}),
	};
	return {
		type: REPLAY_CARRIER_DIAGNOSTIC,
		timestamp: Date.now(),
		// Parsed JSON and copies of it: a JSON object.
		details: { carrier } as unknown as JsonObject,
	};
}

/** The carrier in `message`'s diagnostics. */
function replayCarrierOf(message: AssistantMessage): ReplayCarrier | undefined {
	const stored = message.diagnostics?.find(({ type }) => type === REPLAY_CARRIER_DIAGNOSTIC)?.details?.carrier;
	// Written by `replayCarrierDiagnostic`, maybe by an older version: what replay reads is checked here.
	const carrier = stored as (Partial<ReplayCarrier> & { version?: number }) | null | undefined;
	const isKnown = carrier?.version === 1 || carrier?.version === 2;
	return isKnown && carrier.message && carrier.projection ? (carrier as ReplayCarrier) : undefined;
}

/** The initial system messages the newest answer that has them carries. */
export function initialSystemMessagesOf(messages: readonly Message[]): WireMessage[] | undefined {
	const carried = messages.findLast(
		(message) => message.role === "assistant" && replayCarrierOf(message)?.initialSystemMessages,
	);
	if (carried?.role !== "assistant") return undefined;
	return structuredClone(replayCarrierOf(carried)?.initialSystemMessages);
}

/**
 * For each replayed answer, the system messages its request ended with; `undefined` for an answer that doesn't say, as
 * those of carrier version 1.
 */
export function precedingSystemMessagesOf(messages: readonly Message[]): (readonly WireMessage[] | undefined)[] {
	return messages.flatMap((message) =>
		message.role === "assistant" && replayedAnswerBlocks(message).length > 0
			? [structuredClone(replayCarrierOf(message)?.precedingSystemMessages)]
			: [],
	);
}

/**
 * The effort the newest answer was given at; `undefined` when it isn't known. One with a carrier of version 1 names the
 * effort asked for, not the one it got.
 */
export function newestEffortOf(messages: readonly Message[]): string | undefined {
	const newest = messages.findLast((message) => message.role === "assistant");
	const isKnown = newest !== undefined && replayCarrierOf(newest)?.precedingSystemMessages !== undefined;
	return isKnown ? newest.providerThinkingLevel : undefined;
}

/** An answer's blocks made from Pi's own form of it. */
function canonicalAnswerBlocks(content: AssistantMessage["content"]): NativeContentBlock[] {
	return content.flatMap((block): NativeContentBlock[] => {
		switch (block.type) {
			case "text":
				return block.text.trim() ? [{ type: "text", text: withoutLoneSurrogates(block.text) }] : [];
			case "thinking": {
				if (!block.thinking.trim() || !block.thinkingSignature) return [];
				if (block.redacted) return [{ type: "redacted_thinking", data: block.thinkingSignature }];
				const thinking = withoutLoneSurrogates(block.thinking);
				return [{ type: "thinking", thinking, signature: block.thinkingSignature }];
			}
			case "toolCall": {
				const input = structuredClone(block.arguments);
				return [{ type: "tool_use", id: block.id, name: nativeToolName(block.name), input }];
			}
			default:
				return [];
		}
	});
}

/** The blocks `message` is replayed as: the carried ones while it is unchanged. */
export function replayedAnswerBlocks(message: AssistantMessage): NativeContentBlock[] {
	const carrier = replayCarrierOf(message);
	// Without a carrier (an older session), Pi's signed blocks are the best there is.
	if (carrier === undefined) return canonicalAnswerBlocks(message.content);
	if (JSON.stringify(answerProjection(message)) === JSON.stringify(carrier.projection)) {
		return structuredClone(carrier.message.content);
	}
	// A changed answer must not bring back thinking signed for the old one.
	return canonicalAnswerBlocks(message.content.filter(({ type }) => type !== "thinking"));
}
