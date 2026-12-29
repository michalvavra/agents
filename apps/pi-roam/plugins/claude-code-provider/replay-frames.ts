// Pi's conversation as Claude Code replays it: the messages made fit for Anthropic, the frames written to Claude Code's
// input, and Pi's later system and tool changes, which frames can't carry and the request rewrite puts back
// (`request-rewrite.ts`).

import {
	type Api,
	type AssistantMessage,
	getDeclaredTools,
	getInitialSystemMessage,
	hasToolRedefinitions,
	type ImageContent,
	type Message,
	type Model,
	renderSystemMessageUpdate,
	type SystemMessage,
	type TextContent,
	type ToolResultMessage,
} from "@earendil-works/pi-roam/v1/worker";
import { type NativeToolDeclaration, nativeToolName, prepareClaudeTools } from "./claude-tools.ts";
import type { NativeFrame, WireBlock } from "./native-protocol.ts";
import { REPLAY_CARRIER_DIAGNOSTIC, replayedAnswerBlocks, withoutLoneSurrogates } from "./replay-carrier.ts";

/** The Anthropic beta that takes tool changes in the middle of a conversation. */
export const NATIVE_TOOL_CHANGES_BETA = "mid-conversation-tool-changes-2026-07-01";

/** Keeps the prompt's section about deferred tools in every request, so the first later tool changes no prefix. */
const DEFERRED_TOOL_PLACEHOLDER: NativeToolDeclaration = {
	name: "__pi_deferred_placeholder__",
	description: "Reserved placeholder. Never available. Never call this.",
	input_schema: { type: "object", properties: {}, required: [] },
	defer_loading: true,
};

/** A system message of Pi's to put back into the request. */
export type SystemInjection = {
	/** The assistant message it goes before, counted from 0; `null`: the request's end. */
	readonly beforeAssistant: number | null;
	readonly content: readonly WireBlock[];
};

/** A conversation's tool changes in Anthropic's native form, which keeps the prompt cache. */
export type NativeToolChanges = {
	readonly requestTools: NativeToolDeclaration[];
	readonly systemInjections: SystemInjection[];
};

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

function textOrImageBlock(block: TextContent | ImageContent): WireBlock {
	if (block.type === "text") return { type: "text", text: withoutLoneSurrogates(block.text) };
	return { type: "image", source: { type: "base64", media_type: block.mimeType, data: block.data } };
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

/**
 * `messages`' tool changes in Anthropic's native form; `undefined` when the model lacks it (`supported`), the
 * conversation starts without tools, or a tool was declared twice differently.
 */
export function prepareNativeToolChanges(
	messages: readonly Message[],
	supported: boolean,
): NativeToolChanges | undefined {
	// pi-ai's readers take a mutable array and change nothing.
	const history = [...messages];
	const initialTools = getInitialSystemMessage(history)?.toolsAdded ?? [];
	if (!supported || initialTools.length === 0 || hasToolRedefinitions(history)) return undefined;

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
