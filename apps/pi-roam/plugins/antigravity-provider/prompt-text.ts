// Pi Roam's transcript as an ACP prompt: the whole conversation as one text for a new agy session, or only what is new
// for one that has the rest, with the images beside it.

import { getCurrentSystemPrompt, type Message, type TranscriptContext } from "@earendil-works/pi-roam/v1/worker";

/** One block of an ACP prompt. */
export type PromptBlock =
	| { readonly type: "text"; readonly text: string }
	| { readonly type: "image"; readonly data: string; readonly mimeType: string };

/** The messages people, models and tools wrote. */
export type SpokenMessage = Extract<Message, { role: "user" | "assistant" | "toolResult" }>;

/** An ACP prompt of `text`, then the images of `messages` in order (`[image]` in the text stands for each). */
export function buildPromptBlocks(text: string, messages: readonly Message[]): PromptBlock[] {
	const images = messages.flatMap((message): PromptBlock[] => {
		if ((message.role !== "user" && message.role !== "toolResult") || typeof message.content === "string") return [];
		return message.content.flatMap((item) =>
			item.type === "image" ? [{ type: "image", data: item.data, mimeType: item.mimeType }] : [],
		);
	});
	return [{ type: "text", text }, ...images];
}

/** The user messages at the end of `context`: what a session that has the history hasn't seen. */
export function trailingUserMessages(context: TranscriptContext): Message[] {
	// A system message may stand among them (a changed prompt); the session is told of that apart.
	const last = context.messages.findLastIndex((message) => message.role !== "user" && message.role !== "system");
	return context.messages.slice(last + 1).filter((message) => message.role === "user");
}

/** What a message says, as text. Thinking is left out: it is the model's that thought it. */
function messageText({ content }: SpokenMessage): string {
	if (typeof content === "string") return content;
	const parts: string[] = [];
	for (const item of content) {
		if (item.type === "text") parts.push(item.text);
		else if (item.type === "image") parts.push("[image]");
		else if (item.type === "toolCall") parts.push(`[tool call: ${item.name}(${JSON.stringify(item.arguments)})]`);
	}
	return parts.join("\n");
}

/** The whole transcript as text: the system prompt as it is now, then every message under its speaker. */
export function buildTranscriptText(context: TranscriptContext): string {
	const sections: string[] = [];
	const systemPrompt = getCurrentSystemPrompt(context.messages);
	if (systemPrompt !== "") sections.push(`System:\n${systemPrompt}`);
	for (const message of context.messages) {
		if (message.role === "user" || message.role === "assistant") {
			const text = messageText(message);
			if (text !== "") sections.push(`${message.role === "user" ? "User" : "Assistant"}:\n${text}`);
		} else if (message.role === "toolResult") {
			sections.push(`Tool Result (${message.toolName}):\n${messageText(message)}`);
		}
	}
	return sections.join("\n\n");
}

/** The new user messages as text, after the system prompt when it changed (`undefined`: it didn't). */
export function buildFollowUpText(news: readonly Message[], systemPrompt: string | undefined): string {
	const text = news
		.flatMap((message) => (message.role === "user" ? [messageText(message)] : []))
		.filter((each) => each !== "")
		.join("\n\n");
	return systemPrompt === undefined ? text : `System (replaces the one before):\n${systemPrompt}\n\nUser:\n${text}`;
}
