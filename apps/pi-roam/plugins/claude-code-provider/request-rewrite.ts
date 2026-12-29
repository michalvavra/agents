// The request Claude Code sends, made Pi's again. Claude Code adds reminders to messages, moves its date reminder and
// can't express Pi's later system and tool changes. The rewrite puts Pi's own content back, places those changes, and
// keeps everything before the newest message the same from turn to turn, or the prompt cache would miss. A request that
// no longer matches Pi's history is an error, never a guess.

import { markConversationBreakpoints, markSystemPromptEnd, withoutCacheControl } from "./cache-breakpoints.ts";
import { isWireBlock, type NativeFrame, type WireMessage } from "./native-protocol.ts";
import type { SystemInjection } from "./replay-frames.ts";

/** What Pi's side of a turn's request is. */
export type TurnRequestHistory = {
	readonly frames: readonly NativeFrame[];
	/** The system messages after the first user message, as an earlier request of the conversation had them. */
	readonly initialSystemMessages?: readonly unknown[];
	/** Pi's later system messages; `undefined` when its tool changes aren't sent natively. */
	readonly systemInjections?: readonly SystemInjection[];
};

/** Whether `block` is Claude Code's note after an image it made smaller, which maps coordinates to the original. */
function isImageScaleNote(block: unknown): boolean {
	return isWireBlock(block) && typeof block.text === "string" && /^\[Image: original \d+x\d+/u.test(block.text);
}

/** Whether `block` is Claude Code's note in place of an image it took out to stay under its limits. */
function isMediaRemovedNote(block: unknown): boolean {
	return (
		isWireBlock(block) && typeof block.text === "string" && block.text.startsWith("[media removed: request limit.")
	);
}

function countImages(blocks: readonly unknown[]): number {
	return blocks.filter((block) => isWireBlock(block) && block.type === "image").length;
}

/**
 * Pi's `canonical` blocks, each matched in order to its counterpart in Claude Code's `wire` blocks; what has none was
 * added by Claude Code and goes. Its copies of images stay, as it may have made them smaller, with its note about that.
 * Images it took out stay out: sent back, they would only meet the same limit.
 */
function alignCanonicalBlocks(canonical: readonly unknown[], wire: readonly unknown[], where: string): unknown[] {
	const output: unknown[] = [];
	let cursor = 0;
	const findFromCursor = (matches: (block: unknown) => boolean) =>
		wire.findIndex((block, position) => position >= cursor && matches(block));
	// It takes the oldest out first, so the missing images are the leading ones.
	let removedImages = Math.max(0, countImages(canonical) - countImages(wire));
	for (const [blockIndex, block] of canonical.entries()) {
		if (!isWireBlock(block)) throw new Error(`Claude Code request has an invalid canonical block in ${where}`);
		if (block.type === "image" && removedImages > 0) {
			removedImages -= 1;
			const note = findFromCursor(isMediaRemovedNote);
			if (note >= 0) {
				output.push(withoutCacheControl(wire[note]));
				cursor = note + 1;
			}
			continue;
		}
		const index = findFromCursor(
			(candidate) =>
				isWireBlock(candidate) &&
				candidate.type === block.type &&
				(block.type !== "tool_result" || candidate.tool_use_id === block.tool_use_id),
		);
		const native = wire[index];
		if (!isWireBlock(native)) throw new Error(`Claude Code request lost a ${String(block.type)} block in ${where}`);
		cursor = index + 1;

		if (block.type === "image") {
			output.push(withoutCacheControl(native));
			// Pi writes the same kind of note about images it made smaller itself: that one is matched as text.
			if (isImageScaleNote(wire[cursor]) && !isImageScaleNote(canonical[blockIndex + 1])) {
				output.push(withoutCacheControl(wire[cursor]));
				cursor += 1;
			}
		} else if (block.type === "tool_result" && Array.isArray(block.content) && Array.isArray(native.content)) {
			const content = alignCanonicalBlocks(block.content, native.content, where);
			output.push({ ...structuredClone(block), content });
		} else {
			output.push(structuredClone(block));
		}
	}
	return output;
}

/** A message's content as blocks. */
function contentBlocks(content: unknown): unknown[] {
	if (Array.isArray(content)) return content;
	return typeof content === "string" ? [{ type: "text", text: content }] : [];
}

/** Puts Pi's content back into every user message, in place. */
function restoreUserContent(messages: readonly WireMessage[], frames: readonly NativeFrame[]): void {
	const canonical = frames.filter(({ type }) => type === "user");
	const native = messages.filter(({ role }) => role === "user");
	if (native.length !== canonical.length) {
		throw new Error(
			`Claude Code request has ${native.length} user messages where Pi's history has ${canonical.length}`,
		);
	}
	for (const [index, frame] of canonical.entries()) {
		const message = native[index]!;
		const wire = contentBlocks(message.content);
		const content = alignCanonicalBlocks(frame.message.content, wire, `user message ${index}`);
		// Claude Code may have marked a block that just went: its breakpoint moves to the message's end.
		const marked = wire.findLast((block) => isWireBlock(block) && block.cache_control);
		const last = content.at(-1);
		if (isWireBlock(marked) && isWireBlock(last)) last.cache_control = structuredClone(marked.cache_control);
		message.content = content;
	}
}

/** Where the system messages right after the first user message end. */
function leadingSystemEnd(messages: readonly WireMessage[]): number {
	const end = messages.findIndex(({ role }, index) => index > 0 && role !== "system");
	return end < 0 ? messages.length : end;
}

function messageText({ content }: WireMessage): string {
	return contentBlocks(content)
		.map((block) => (isWireBlock(block) && typeof block.text === "string" ? block.text : ""))
		.join("");
}

function leadingSystemText(messages: readonly WireMessage[]): string {
	return messages.slice(1, leadingSystemEnd(messages)).map(messageText).join("\n");
}

/**
 * `messages` without later system messages that only repeat the leading ones. Claude Code adds a date reminder after
 * the newest message when it replays a history, and a warm process has none there: kept, the prefix would differ.
 */
function withoutRepeatedSystemMessages(messages: readonly WireMessage[]): WireMessage[] {
	const leadingEnd = leadingSystemEnd(messages);
	const leadingText = leadingSystemText(messages);
	return messages.filter((message, index) => {
		if (index < leadingEnd || message.role !== "system") return true;
		const text = messageText(message);
		return text === "" || !leadingText.includes(text);
	});
}

/** The text of a block that is only Claude Code's date reminder. */
function dateReminderText(block: unknown): string | undefined {
	const text = isWireBlock(block) && block.type === "text" && typeof block.text === "string" ? block.text.trim() : "";
	return /^Today's date is \d{4}-\d{2}-\d{2}\.$/u.test(text) ? text : undefined;
}

/**
 * `messages` with the newest date reminder at the end and no other after the leading ones. Once the date changes, a warm
 * process keeps the reminder where that turn ended and a fresh one adds it after the newest message. At the end, past
 * the last breakpoint, both have the same prefix and the model still learns the date.
 */
function withDateReminderAtEnd(messages: readonly WireMessage[]): WireMessage[] {
	const leadingEnd = leadingSystemEnd(messages);
	const dates: string[] = [];
	const output = messages.flatMap((message, index) => {
		if (index < leadingEnd || message.role !== "system") return [message];
		const blocks = contentBlocks(message.content);
		const rest = blocks.filter((block) => dateReminderText(block) === undefined);
		if (rest.length === blocks.length) return [message];
		dates.push(...blocks.flatMap((block) => dateReminderText(block) ?? []));
		return rest.length > 0 ? [{ ...message, content: rest }] : [];
	});
	const newest = dates.at(-1);
	if (newest === undefined || leadingSystemText(messages).includes(newest)) return output;
	return [...output, { role: "system", content: newest }];
}

/** `messages` with each of `injections` before its assistant message, or at the end. */
function withSystemInjections(messages: readonly WireMessage[], injections: readonly SystemInjection[]): WireMessage[] {
	const placed = Map.groupBy(injections, ({ beforeAssistant }) => beforeAssistant);
	const take = (at: number | null): WireMessage[] => {
		const found = placed.get(at) ?? [];
		placed.delete(at);
		return found.map(({ content }) => ({ role: "system", content: structuredClone(content) }));
	};
	const output: WireMessage[] = [];
	let answers = 0;
	for (const message of messages) {
		if (message.role === "assistant") output.push(...take(answers++));
		output.push(message);
	}
	output.push(...take(null));
	if (placed.size > 0) throw new Error("Claude Code request lost an assistant boundary needed by system history");
	return output;
}

/** Claude Code's request `body` with Pi's `history`; see the file's head. */
export function rewriteTurnRequest(body: Buffer, history: TurnRequestHistory): Buffer {
	const { frames, initialSystemMessages = [], systemInjections } = history;
	// Claude Code's own request; its messages are checked against Pi's history below.
	const payload = JSON.parse(body.toString("utf8")) as { messages?: WireMessage[]; system?: unknown };
	const received = payload.messages ?? [];
	// A prompt that looks like a slash command ("/tmp/x.jpg ...") arrives as a plain string.
	const first = received[0];
	if (first?.role !== "user" || !(typeof first.content === "string" || Array.isArray(first.content))) {
		throw new Error("Claude Code request is missing its initial user message");
	}
	restoreUserContent(received, frames);
	if (initialSystemMessages.length > 0) {
		// The system messages an earlier request of this conversation had, as they were captured from it.
		const captured = structuredClone(initialSystemMessages) as WireMessage[];
		received.splice(1, leadingSystemEnd(received) - 1, ...captured);
	}
	let messages = withDateReminderAtEnd(withoutRepeatedSystemMessages(received));
	if (systemInjections !== undefined) {
		messages = withSystemInjections(messages, systemInjections);
		markSystemPromptEnd(payload.system);
	}
	if (initialSystemMessages.length > 0 || systemInjections !== undefined) markConversationBreakpoints(messages);
	return Buffer.from(JSON.stringify({ ...payload, messages }));
}

/**
 * The system messages Claude Code put after the first user message of its request `body`, for the conversation's later
 * requests. The replay of an older session has its date reminder at the end instead: it is taken from there.
 */
export function capturedSystemMessages(body: Buffer | undefined): unknown[] | undefined {
	if (body === undefined) return undefined;
	let messages: WireMessage[] | undefined;
	try {
		// Claude Code's own request, the one `rewriteTurnRequest` read.
		messages = (JSON.parse(body.toString("utf8")) as { messages?: WireMessage[] }).messages;
	} catch {
		return undefined;
	}
	if (messages?.[0]?.role !== "user") return undefined;
	const leadingEnd = leadingSystemEnd(messages);
	const trailingStart = messages.findLastIndex(({ role }) => role !== "system") + 1;
	const systems = [...messages.slice(1, leadingEnd), ...messages.slice(Math.max(leadingEnd, trailingStart))];
	return systems.length > 0 ? systems : undefined;
}
