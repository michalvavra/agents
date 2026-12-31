// The request Claude Code sends, made Pi's again. Claude Code adds reminders to messages, marks an effort of its own and
// can't express Pi's later system and tool changes. The rewrite puts Pi's own content back, places those changes, and
// keeps everything before the newest message the same from turn to turn, or the prompt cache would miss. A request that
// no longer matches Pi's history is an error, never a guess.
//
// It also marks the prompt cache. Anthropic takes at most four breakpoints (`cache_control`): Claude Code's system prompt
// and tools use up to two, so the conversation gets the other two, and this file owns them.

import type { SentSystemMessages, SystemInjection } from "./conversation-replay.ts";
import { isWireBlock, type NativeFrame, type WireBlock, type WireMessage } from "./native-protocol.ts";

/** What Pi's side of a turn's request is. */
export type TurnRequestHistory = {
	readonly frames: readonly NativeFrame[];
	/** The system messages after the first user message, as an earlier request of the conversation had them. */
	readonly initialSystemMessages?: readonly WireMessage[];
	/** For each answer, the system messages its request ended with; `undefined`: its carrier doesn't say. */
	readonly precedingSystemMessages?: readonly (readonly WireMessage[] | undefined)[];
	/** Pi's later system messages; `undefined` when its tool changes aren't sent natively. */
	readonly systemInjections?: readonly SystemInjection[];
	/** The effort asked for; `undefined`: no thinking, or by a budget. */
	readonly effort?: {
		readonly level: string;
		/** The model takes it per message. */
		readonly isMarked: boolean;
		/** The effort of the answer before, when it is known. */
		readonly before?: string;
	};
};

/** A request as it goes to Anthropic. */
export type RewrittenRequest = {
	readonly body: Buffer;
	/** Anthropic betas it needs beside Claude Code's. */
	readonly betas: readonly string[];
	/** What later requests repeat, stored with the answer. */
	readonly systemMessages: SentSystemMessages;
	/** The effort of its answer; `undefined` without thinking, or by a budget. */
	readonly effort: string | undefined;
};

/** The Anthropic beta that takes an effort on a system message. */
const EFFORT_MARKERS_BETA = "mid-conversation-output-config-2026-07-01";

/**
 * Claude Code's request `body` with Pi's `history`; see the file's head. What isn't Pi's is only ever added at the end,
 * and stays there in later requests: Anthropic drops thinking once anything before it changed. An effort marked on a
 * message outranks the request's own, and Claude Code marks one of its own choice.
 */
export function rewriteTurnRequest(body: Buffer, history: TurnRequestHistory): RewrittenRequest {
	const { frames, initialSystemMessages, precedingSystemMessages = [], systemInjections, effort } = history;
	// Claude Code's own request; its messages are checked against Pi's history below.
	const payload = JSON.parse(body.toString("utf8")) as {
		messages?: WireMessage[];
		system?: unknown;
		output_config?: { effort?: string };
	};
	const received = payload.messages ?? [];
	// A prompt that looks like a slash command ("/tmp/x.jpg ...") arrives as a plain string.
	const first = received[0];
	if (first?.role !== "user" || !(typeof first.content === "string" || Array.isArray(first.content))) {
		throw new Error("Claude Code request is missing its initial user message");
	}
	restoreUserContent(received, frames);
	const { conversation, sent } = systemMessagesOf(received, history);
	// Without an effort none may be marked. The conversation keeps its marks for when it thinks again.
	const sendable = (messages: readonly WireMessage[]) =>
		structuredClone(effort === undefined ? messages.flatMap(withoutEffort) : [...messages]);
	const messages = [
		...withSystemMessages(
			[first, ...sendable(sent.initial), ...conversation],
			systemInjections ?? [],
			precedingSystemMessages.map((earlier) => sendable(earlier ?? [])),
		),
		...sendable(sent.preceding),
	];
	if (systemInjections !== undefined) markSystemPromptEnd(payload.system);
	if (initialSystemMessages !== undefined || systemInjections !== undefined) markConversationBreakpoints(messages);
	return {
		body: Buffer.from(JSON.stringify({ ...payload, messages })),
		betas: messages.some(hasEffort) ? [EFFORT_MARKERS_BETA] : [],
		systemMessages: sent,
		effort: effort && (lastEffortIn(messages) ?? payload.output_config?.effort),
	};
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

function countImages(blocks: readonly unknown[]): number {
	return blocks.filter((block) => isWireBlock(block) && block.type === "image").length;
}

/** Whether `block` is Claude Code's note in place of an image it took out to stay under its limits. */
function isMediaRemovedNote(block: unknown): boolean {
	return (
		isWireBlock(block) && typeof block.text === "string" && block.text.startsWith("[media removed: request limit.")
	);
}

/** Whether `block` is Claude Code's note after an image it made smaller, which maps coordinates to the original. */
function isImageScaleNote(block: unknown): boolean {
	return isWireBlock(block) && typeof block.text === "string" && /^\[Image: original \d+x\d+/u.test(block.text);
}

/** A message's content as blocks. */
function contentBlocks(content: unknown): unknown[] {
	if (Array.isArray(content)) return content;
	return typeof content === "string" ? [{ type: "text", text: content }] : [];
}

/**
 * What of the request `received` isn't Pi's: the system messages it is to have, and the `conversation` after the first
 * ones without Claude Code's own. Whatever an earlier request had stays as it was: only a new date and a new effort are
 * added, at the end.
 */
function systemMessagesOf(
	received: readonly WireMessage[],
	{ frames, initialSystemMessages, precedingSystemMessages = [], effort }: TurnRequestHistory,
): { readonly conversation: WireMessage[]; readonly sent: SentSystemMessages } {
	const leadingEnd = leadingSystemEnd(received);
	const own = received.slice(1, leadingEnd);
	const isMarked = effort?.isMarked || [...(initialSystemMessages ?? []), ...received].some(hasEffort);
	// Between tool calls the turn keeps its effort: a new one waits for the next message. It is still marked when the
	// history lost it (a compaction), or when another model began the turn.
	const kept = hasNewInput(frames) ? undefined : effort?.before;
	const level = isMarked ? (kept ?? effort?.level) : undefined;
	const initial =
		initialSystemMessages ?? (level === undefined ? own.flatMap(withoutEffort) : withInitialEffort(own, level));

	const leadingText = initial.map(messageText).join("\n");
	const { conversation, newestDate } = withoutLaterReminders(
		received.slice(leadingEnd),
		leadingText,
		precedingSystemMessages,
	);
	const sentBefore = [...initial, ...precedingSystemMessages.flatMap((earlier) => earlier ?? [])];
	const preceding: WireMessage[] = [];
	if (newestDate !== undefined && newestDate !== lastDateIn(sentBefore)) {
		preceding.push({ role: "system", content: newestDate });
	}
	if (level !== undefined && level !== lastEffortIn(sentBefore)) preceding.push(effortMarker(level));
	return { conversation, sent: { initial, preceding } };
}

/** Where the system messages right after the first user message end. */
function leadingSystemEnd(messages: readonly WireMessage[]): number {
	const end = messages.findIndex(({ role }, index) => index > 0 && role !== "system");
	return end < 0 ? messages.length : end;
}

function hasEffort({ output_config }: WireMessage): boolean {
	return output_config !== undefined;
}

/** Whether the frame to answer says something new; one of tool results alone goes on with the turn before it. */
function hasNewInput(frames: readonly NativeFrame[]): boolean {
	return frames.at(-1)?.message.content.some((block) => !isWireBlock(block) || block.type !== "tool_result") === true;
}

/** `initial` with `effort` as their only one, in a message of its own where Claude Code marked none. */
function withInitialEffort(initial: readonly WireMessage[], effort: string): WireMessage[] {
	const marked = initial.find(({ output_config }) => output_config !== undefined);
	const others = initial.flatMap((message) =>
		message === marked ? [{ ...message, output_config: { effort } }] : withoutEffort(message),
	);
	return marked === undefined ? [...others, effortMarker(effort)] : others;
}

/** `message` without an effort; none when it held nothing else. */
function withoutEffort({ output_config: _effort, ...message }: WireMessage): WireMessage[] {
	return contentBlocks(message.content).length === 0 ? [] : [message];
}

function effortMarker(effort: string): WireMessage {
	return { role: "system", content: [], output_config: { effort } };
}

function messageText({ content }: WireMessage): string {
	return contentBlocks(content)
		.map((block) => (isWireBlock(block) && typeof block.text === "string" ? block.text : ""))
		.join("");
}

/**
 * The messages after the leading ones without Claude Code's own system messages, and the newest date among those. Some it
 * keeps where they were, some it sends once or moves (the date): sent on, they would change what comes before an answer.
 * Before an answer whose carrier doesn't say what was sent there (`preceding`), they stay: it was signed with them.
 */
function withoutLaterReminders(
	messages: readonly WireMessage[],
	leadingText: string,
	preceding: NonNullable<TurnRequestHistory["precedingSystemMessages"]>,
): { readonly conversation: WireMessage[]; readonly newestDate: string | undefined } {
	const output: WireMessage[] = [];
	let reminders: WireMessage[] = [];
	let newestDate: string | undefined;
	let answers = 0;
	for (const message of messages) {
		if (message.role === "system") {
			const blocks = contentBlocks(message.content);
			const rest = blocks.filter((block) => dateReminderText(block) === undefined);
			newestDate = blocks.flatMap((block) => dateReminderText(block) ?? []).at(-1) ?? newestDate;
			const kept = rest.length === blocks.length ? message : { ...message, content: rest };
			const text = messageText(kept);
			if (text === "" || !leadingText.includes(text)) reminders.push(...withoutEffort(kept));
			continue;
		}
		if (message.role === "assistant") {
			if (preceding[answers] === undefined) output.push(...reminders);
			answers += 1;
			reminders = [];
		}
		output.push(message);
	}
	return { conversation: output, newestDate };
}

/** The text of a block that is only Claude Code's date reminder. */
function dateReminderText(block: unknown): string | undefined {
	const text = isWireBlock(block) && block.type === "text" && typeof block.text === "string" ? block.text.trim() : "";
	return /^Today's date is \d{4}-\d{2}-\d{2}\.$/u.test(text) ? text : undefined;
}

/** The last date `messages` tell. */
function lastDateIn(messages: readonly WireMessage[]): string | undefined {
	return messages
		.flatMap((message) => messageText(message).match(/Today's date is \d{4}-\d{2}-\d{2}\./gu) ?? [])
		.at(-1);
}

/** The effort `messages` mark last. */
function lastEffortIn(messages: readonly WireMessage[]): string | undefined {
	return messages.findLast(({ output_config }) => output_config !== undefined)?.output_config?.effort;
}

/**
 * `messages` with the system messages of each answer before it: Pi's `injections`, then those sent in its request
 * (`preceding`). Pi's newest stand at the end.
 */
function withSystemMessages(
	messages: readonly WireMessage[],
	injections: readonly SystemInjection[],
	preceding: readonly (readonly WireMessage[])[],
): WireMessage[] {
	const placed = Map.groupBy(injections, ({ beforeAssistant }) => beforeAssistant);
	const take = (at: number | null): WireMessage[] => {
		const found = placed.get(at) ?? [];
		placed.delete(at);
		return found.map(({ content }) => ({ role: "system", content: structuredClone(content) }));
	};
	const output: WireMessage[] = [];
	let answers = 0;
	for (const message of messages) {
		if (message.role === "assistant") {
			output.push(...take(answers), ...(preceding[answers] ?? []));
			answers += 1;
		}
		output.push(message);
	}
	output.push(...take(null));
	if (placed.size > 0) throw new Error("Claude Code request lost an assistant boundary needed by system history");
	return output;
}

const HOUR_BREAKPOINT = { type: "ephemeral", ttl: "1h" } as const;

/** Marks only the end of the request's system prompt, in place. */
function markSystemPromptEnd(system: unknown): void {
	if (!Array.isArray(system)) return;
	clearBreakpoints(system);
	const last: unknown = system.at(-1);
	if (isWireBlock(last)) last.cache_control = { ...HOUR_BREAKPOINT };
}

/**
 * Marks a replayed conversation, in place: the end of the newest message, and the previous user message, which the last
 * request ended with. Until there are three user messages, the environment message keeps Claude Code's own marker
 * instead of the second.
 */
function markConversationBreakpoints(messages: readonly WireMessage[]): void {
	// Claude Code marks its newest user message and its date reminder. Kept once Pi's own system messages follow them,
	// those made five breakpoints and a 400 ("A maximum of 4 blocks with cache_control").
	for (const [index, message] of messages.entries()) {
		const isEnvironment = message.role === "system" && index === 1 && index < messages.length - 1;
		if (!isEnvironment && Array.isArray(message.content)) clearBreakpoints(message.content);
	}
	const userMessages = messages.filter(({ role }) => role === "user");
	const previousUser = userMessages.at(-2);
	if (userMessages.length >= 3 && previousUser !== undefined) {
		// An exact boundary: automatic lookback from the newest breakpoint is unreliable, with images above all.
		for (const message of messages) {
			if (message.role === "system") message.content = withoutCacheControl(message.content);
		}
		markMessageEnd(previousUser);
	}
	// Never a trailing system message: an effort mark has no block to hold a breakpoint, and the next request marks this
	// message too, as its previous user message.
	const finalIndex = messages.findLastIndex(({ role }) => role !== "system");
	for (const message of messages.slice(finalIndex + 1)) message.content = withoutCacheControl(message.content);
	const final = messages[finalIndex];
	if (final !== undefined) markMessageEnd(final);
}

/** Marks the end of `message`, its only breakpoint. */
function markMessageEnd(message: WireMessage): void {
	if (typeof message.content === "string") {
		message.content = [{ type: "text", text: message.content, cache_control: { ...HOUR_BREAKPOINT } }];
		return;
	}
	if (!Array.isArray(message.content)) return;
	const last: unknown = message.content.at(-1);
	if (!isWireBlock(last)) return;
	clearBreakpoints(message.content);
	last.cache_control = { ...HOUR_BREAKPOINT };
}

/** Takes the breakpoints off `blocks` themselves, not what is in them: that is the model's or a tool's own data. */
function clearBreakpoints(blocks: readonly unknown[]): void {
	for (const block of blocks) if (isWireBlock(block)) delete block.cache_control;
}

/** `value` without a `cache_control` at any depth. For content Claude Code made: a tool call's input may have one. */
function withoutCacheControl(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(withoutCacheControl);
	if (!isWireBlock(value)) return value;
	const output: WireBlock = {};
	for (const [key, child] of Object.entries(value)) {
		if (key !== "cache_control") output[key] = withoutCacheControl(child);
	}
	return output;
}
