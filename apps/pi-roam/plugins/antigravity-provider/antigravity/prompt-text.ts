// Helpers shared by the text-only and the bridged stream: flatten a transcript into one text prompt, usage, stop reasons.

import {
	type AssistantMessage,
	getCurrentSystemPrompt,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";

/** One block of an ACP prompt. */
export type PromptBlock =
	| { readonly type: "text"; readonly text: string }
	| { readonly type: "image"; readonly data: string; readonly mimeType: string };

/** An ACP prompt of `text`, then the images of `messages` in order (`[image]` in the text stands for each). */
export function promptBlocks(text: string, messages: TranscriptContext["messages"]): PromptBlock[] {
	const blocks: PromptBlock[] = [{ type: "text", text }];
	for (const message of messages) {
		if ((message.role !== "user" && message.role !== "toolResult") || typeof message.content === "string") continue;
		for (const item of message.content) {
			if (item.type === "image") blocks.push({ type: "image", data: item.data, mimeType: item.mimeType });
		}
	}
	return blocks;
}

/** The user messages at the end of `context`: what a session that has the history hasn't seen. */
export function trailingUserMessages(context: TranscriptContext): TranscriptContext["messages"] {
	// A system message may stand among them (a changed prompt); the session is told of that apart.
	const last = context.messages.findLastIndex((message) => message.role !== "user" && message.role !== "system");
	return context.messages.slice(last + 1).filter((message) => message.role === "user");
}

export function emptyUsage(): AssistantMessage["usage"] {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

export function formatMessageContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (typeof block !== "object" || block === null) continue;
		const b = block as { type?: unknown; text?: unknown; name?: unknown; arguments?: unknown };
		if (b.type === "text" && typeof b.text === "string") parts.push(b.text);
		else if (b.type === "image") parts.push("[image]");
		else if (b.type === "toolCall" && typeof b.name === "string") {
			parts.push(`[tool call: ${b.name}(${JSON.stringify(b.arguments ?? {})})]`);
		}
	}
	return parts.join("\n");
}

export function buildPromptText(context: TranscriptContext): string {
	const sections: string[] = [];
	const systemPrompt = getCurrentSystemPrompt(context.messages);
	if (systemPrompt) sections.push(`System:\n${systemPrompt}`);
	for (const msg of context.messages) {
		if (msg.role === "user") {
			const text = formatMessageContent(msg.content);
			if (text) sections.push(`User:\n${text}`);
		} else if (msg.role === "assistant") {
			const text = formatMessageContent(msg.content);
			if (text) sections.push(`Assistant:\n${text}`);
		} else if (msg.role === "toolResult") {
			const text = formatMessageContent(msg.content);
			sections.push(`Tool Result (${msg.toolName}):\n${text}`);
		}
	}
	return sections.join("\n\n");
}

/** The text of `messages`, together. */
export function userText(messages: TranscriptContext["messages"]): string {
	return messages
		.map((message) => ("content" in message ? formatMessageContent(message.content) : ""))
		.filter((text) => text !== "")
		.join("\n\n");
}

export function mapStopReason(
	reason: string,
	providerName = "The provider",
): { stopReason: "stop" | "length" | "aborted" | "error"; errorMessage?: string } {
	switch (reason) {
		case "end_turn":
		case "stop_sequence":
			return { stopReason: "stop" };
		case "max_tokens":
			return { stopReason: "length" };
		case "cancelled":
			return { stopReason: "aborted" };
		case "refusal":
			return { stopReason: "error", errorMessage: `${providerName} refused to complete the request.` };
		default:
			return { stopReason: "error", errorMessage: `Unhandled ${providerName} stop reason: ${reason}` };
	}
}
