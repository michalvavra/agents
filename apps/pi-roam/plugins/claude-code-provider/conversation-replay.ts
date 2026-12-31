// Pi's conversation as Claude Code replays it: the messages made fit for Anthropic, the frames written to Claude Code's
// input, and Pi's later system and tool changes, which frames can't carry and the request rewrite puts back
// (`request-rewrite.ts`).
//
// And what an answer stores for that, the carrier: its native form, kept in its diagnostics
// (`claude-code.native-assistant.v1`) and sent back in later turns. Anthropic checks the signatures of thinking blocks,
// so an answer must be replayed exactly as it came; Pi's own form of it loses fields. The carrier is used only while the
// answer still says what it said then. Stored in sessions: a new shape is a new version, and every version stays
// readable (`replayCarrierOf`).

import { isDeepStrictEqual } from "node:util";
import {
	type Api,
	type AssistantMessage,
	type AssistantMessageDiagnostic,
	getDeclaredTools,
	getInitialSystemMessage,
	hasToolRedefinitions,
	type ImageContent,
	type JsonObject,
	type Message,
	type Model,
	renderSystemMessageUpdate,
	type SystemMessage,
	type TextContent,
	type ToolResultMessage,
} from "@earendil-works/pi-roam/v1/worker";
import { type NativeToolDeclaration, nativeToolName, prepareClaudeTools } from "./claude-tools.ts";
import type { NativeContentBlock, NativeFrame, NativeMessage, WireBlock, WireMessage } from "./native-protocol.ts";

/** A system message of Pi's to put back into the request. */
export type SystemInjection = {
	/** The assistant message it goes before, counted from 0; `null`: the request's end. */
	readonly beforeAssistant: number | null;
	readonly content: readonly WireBlock[];
};

/** A conversation's tool changes in Anthropic's native form, which keeps the prompt cache. */
type NativeToolChanges = {
	readonly requestTools: NativeToolDeclaration[];
	readonly systemInjections: SystemInjection[];
};

/** The system messages of a request that aren't Pi's, which every later request has at the same places. */
export type SentSystemMessages = {
	/** After the first user message. */
	readonly initial: readonly WireMessage[];
	/** At the request's end, right before its answer. */
	readonly preceding: readonly WireMessage[];
};

/** `messages` as `model` can take them: tool calls paired, other models' answers without what only those models read. */
export function prepareReplayMessages(messages: readonly Message[], model: Model<Api>): Message[] {
	let ids: ReadonlyMap<string, string> = new Map();
	return withPairedToolCalls(messages).map((message) => {
		if (message.role === "toolResult") {
			const id = ids.get(message.toolCallId);
			return id === undefined || id === message.toolCallId ? message : { ...message, toolCallId: id };
		}
		if (message.role !== "assistant") return message;
		const own = message.provider === model.provider && message.api === model.api && message.model === model.id;
		ids = own ? new Map() : acceptedToolCallIds(message);
		return own ? message : foreignAnswer(message, ids);
	});
}

/** `messages` without failed answers and their results, and with a result for every tool call. */
function withPairedToolCalls(messages: readonly Message[]): Message[] {
	const output: Message[] = [];
	const pending = new Map<string, string>();
	const answerPending = () => {
		for (const [toolCallId, toolName] of pending) {
			output.push({
				role: "toolResult",
				toolCallId,
				toolName,
				content: [{ type: "text", text: "No result provided" }],
				isError: true,
				timestamp: Date.now(),
			});
		}
		pending.clear();
	};
	for (const message of messages) {
		if (message.role === "toolResult") {
			if (pending.delete(message.toolCallId)) output.push(message);
			continue;
		}
		if (message.role !== "system") answerPending();
		if (message.role === "assistant") {
			if (message.stopReason === "error" || message.stopReason === "aborted") continue;
			for (const block of message.content) if (block.type === "toolCall") pending.set(block.id, block.name);
		}
		output.push(message);
	}
	answerPending();
	return output;
}

/** Ids Anthropic accepts for the tool calls of `message`, by their own ids, no two alike. */
function acceptedToolCallIds(message: AssistantMessage): Map<string, string> {
	const calls = message.content.flatMap((block) => (block.type === "toolCall" ? [block.id] : []));
	// Every id is taken from the start, so a changed one can't get a later sibling's.
	const used = new Set(calls);
	const accepted = new Map<string, string>();
	let suffix = 0;
	for (const raw of calls) {
		if (accepted.has(raw)) continue;
		const base = raw.replace(/[^a-zA-Z0-9_-]/gu, "_").slice(0, 64);
		let id = base;
		while (id !== raw && used.has(id)) {
			const tail = `_${++suffix}`;
			id = base.slice(0, 64 - tail.length) + tail;
		}
		used.add(id);
		accepted.set(raw, id);
	}
	return accepted;
}

/** The diagnostic type the carrier is stored under. */
const REPLAY_CARRIER_DIAGNOSTIC = "claude-code.native-assistant.v1";

/** Another model's answer, its tool calls under `ids`. Its thinking goes: only its own model accepts the signatures. */
function foreignAnswer(message: AssistantMessage, ids: ReadonlyMap<string, string>): AssistantMessage {
	return {
		...message,
		diagnostics: message.diagnostics?.filter(({ type }) => type !== REPLAY_CARRIER_DIAGNOSTIC),
		content: message.content.flatMap((block): AssistantMessage["content"] => {
			if (block.type === "text") return [{ type: "text", text: block.text }];
			if (block.type !== "toolCall") return [];
			const { thoughtSignature: _thoughtSignature, ...toolCall } = block;
			return [{ ...toolCall, id: ids.get(block.id) ?? block.id }];
		}),
	};
}

/** The frames of `messages`, neighbouring user messages and tool results as one. Throws unless the last asks for an answer. */
export function prepareReplayFrames(messages: readonly Message[]): NativeFrame[] {
	const frames: NativeFrame[] = [];
	for (const source of messages) {
		const message = frameMessageOf(source);
		if (message === undefined || message.content.length === 0) continue;
		const previous = frames.at(-1);
		if (message.role === "user" && previous?.type === "user") previous.message.content.push(...message.content);
		else frames.push({ type: message.role, message });
	}
	if (frames.at(-1)?.type !== "user") {
		throw new Error("Claude Code history must end in a non-empty user or tool-result message");
	}
	for (const frame of frames.slice(0, -1)) if (frame.type === "user") frame.shouldQuery = false;
	return frames;
}

/** `message` as the frame that replays it; none for a system message. */
function frameMessageOf(message: Message): NativeFrame["message"] | undefined {
	switch (message.role) {
		case "user":
			return { role: "user", content: userBlocks(message.content) };
		case "toolResult": {
			const result = {
				type: "tool_result",
				tool_use_id: message.toolCallId,
				content: toolResultContent(message),
				is_error: message.isError,
			};
			return { role: "user", content: [result] };
		}
		case "assistant":
			// Claude Code strips signed thinking from replayed answers whose model it can't confirm. The model that
			// answered is surer than the one asked for: an alias like "default" can't be confirmed, and may move.
			return {
				role: "assistant",
				content: replayedAnswerBlocks(message),
				model: message.responseModel ?? message.model,
			};
		default:
			return undefined;
	}
}

/** A user message's blocks. Claude Code drops blank text, so one kept here would have no counterpart in its request. */
function userBlocks(content: string | readonly (TextContent | ImageContent)[]): WireBlock[] {
	const blocks = typeof content === "string" ? [{ type: "text" as const, text: content }] : content;
	return blocks.filter((block) => block.type !== "text" || block.text.trim()).map(textOrImageBlock);
}

/** A tool result's content. Claude Code makes an error's one text without its images, so Pi's must be the same. */
function toolResultContent({ content, isError }: ToolResultMessage): string | WireBlock[] {
	if (!isError && content.some(({ type }) => type === "image")) return content.map(textOrImageBlock);
	const texts = content.flatMap((block) => (block.type === "text" ? [block.text] : []));
	return withoutLoneSurrogates(texts.join("\n"));
}

function textOrImageBlock(block: TextContent | ImageContent): WireBlock {
	if (block.type === "text") return { type: "text", text: withoutLoneSurrogates(block.text) };
	return { type: "image", source: { type: "base64", media_type: block.mimeType, data: block.data } };
}

/** The Anthropic beta that takes tool changes in the middle of a conversation. */
export const NATIVE_TOOL_CHANGES_BETA = "mid-conversation-tool-changes-2026-07-01";

/** Keeps the prompt's section about deferred tools in every request, so the first later tool changes no prefix. */
const DEFERRED_TOOL_PLACEHOLDER: NativeToolDeclaration = {
	name: "__pi_deferred_placeholder__",
	description: "Reserved placeholder. Never available. Never call this.",
	input_schema: { type: "object", properties: {}, required: [] },
	defer_loading: true,
};

/**
 * `messages`' tool changes in Anthropic's native form, for a model that takes it; `undefined` when the conversation
 * starts without tools, or a tool was declared twice differently.
 */
export function prepareNativeToolChanges(messages: readonly Message[]): NativeToolChanges | undefined {
	// pi-ai's readers take a mutable array and change nothing.
	const history = [...messages];
	const initialTools = getInitialSystemMessage(history)?.toolsAdded ?? [];
	if (initialTools.length === 0 || hasToolRedefinitions(history)) return undefined;

	const initialNames = new Set(initialTools.map(({ name }) => name));
	const declared = getDeclaredTools(history);
	const { nativeTools } = prepareClaudeTools(declared);
	const isInitial = (index: number) => initialNames.has(declared[index]?.name ?? "");
	const initial = nativeTools.filter((_tool, index) => isInitial(index));
	const later = nativeTools.filter((_tool, index) => !isInitial(index));
	return {
		requestTools: [
			...initial.slice(0, -1),
			// The cached prefix ends with the tools the conversation started with.
			{ ...initial.at(-1), cache_control: { type: "ephemeral", ttl: "1h" } },
			structuredClone(DEFERRED_TOOL_PLACEHOLDER),
			...later.map((tool) => ({ ...tool, defer_loading: true })),
		],
		systemInjections: systemInjectionsOf(messages),
	};
}

/** `messages`' system messages after the first, each before the answer that followed it. */
function systemInjectionsOf(messages: readonly Message[]): SystemInjection[] {
	const injections: SystemInjection[] = [];
	let pending: WireBlock[][] = [];
	let answers = 0;
	const place = (beforeAssistant: number | null) => {
		for (const content of pending) injections.push({ beforeAssistant, content });
		pending = [];
	};
	for (const message of messages.slice(1)) {
		if (message.role === "system") {
			const blocks = systemUpdateBlocks(message);
			if (blocks.length > 0) pending.push(blocks);
		} else if (message.role === "assistant" && replayedAnswerBlocks(message).length > 0) {
			place(answers);
			answers += 1;
		}
	}
	place(null);
	return injections;
}

/** A later system message of Pi's as Anthropic's blocks: its text, then its tool changes. */
function systemUpdateBlocks(message: SystemMessage): WireBlock[] {
	const text = renderSystemMessageUpdate(message);
	const change = (type: string, { name }: { readonly name: string }): WireBlock => ({
		type,
		tool: { type: "tool_reference", name: nativeToolName(name) },
	});
	return [
		...(text ? [{ type: "text", text: withoutLoneSurrogates(text) }] : []),
		...(message.toolsRemoved ?? []).map((tool) => change("tool_removal", tool)),
		...(message.toolsAdded ?? []).map((tool) => change("tool_addition", tool)),
	];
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

function answerProjection(message: AssistantMessage): AnswerProjection {
	return {
		text: visibleText(message),
		toolCalls: message.content.flatMap((block) =>
			block.type === "toolCall" ? [{ id: block.id, name: block.name, input: structuredClone(block.arguments) }] : [],
		),
	};
}

function visibleText({ content }: AssistantMessage): string {
	return content
		.map((block) => (block.type === "text" ? block.text : ""))
		.join("")
		.trim();
}

/** The carrier in `message`'s diagnostics. */
function replayCarrierOf(message: AssistantMessage): ReplayCarrier | undefined {
	const stored = message.diagnostics?.find(({ type }) => type === REPLAY_CARRIER_DIAGNOSTIC)?.details?.carrier;
	// Written by `replayCarrierDiagnostic`, maybe by an older version: what replay reads is checked here.
	const carrier = stored as (Partial<ReplayCarrier> & { version?: number }) | null | undefined;
	const isKnown = carrier?.version === 1 || carrier?.version === 2;
	return isKnown && carrier.message && carrier.projection ? (carrier as ReplayCarrier) : undefined;
}

/** The blocks `message` is replayed as: the carried ones while it is unchanged. */
export function replayedAnswerBlocks(message: AssistantMessage): NativeContentBlock[] {
	const carrier = replayCarrierOf(message);
	// Without a carrier (an older session), Pi's signed blocks are the best there is.
	if (carrier === undefined) return canonicalAnswerBlocks(message.content);
	if (isUnchanged(message, carrier.projection)) return structuredClone(carrier.message.content);
	// A changed answer must not bring back thinking signed for the old one.
	return canonicalAnswerBlocks(message.content.filter(({ type }) => type !== "thinking"));
}

/** Whether `message` still says and calls what `projection` was made from. */
function isUnchanged(message: AssistantMessage, projection: AnswerProjection): boolean {
	if (visibleText(message) !== projection.text) return false;
	const calls = message.content.filter((block) => block.type === "toolCall");
	return (
		calls.length === projection.toolCalls.length &&
		projection.toolCalls.every(({ id, name, input }, index) => {
			const call = calls[index]!;
			return call.id === id && call.name === name && isDeepStrictEqual(call.arguments, input);
		})
	);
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

/** `text` without half characters, which Anthropic's API refuses. */
function withoutLoneSurrogates(text: string): string {
	return text.replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
}
