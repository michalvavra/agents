// Where a rewritten request marks its prompt cache. Anthropic takes at most four breakpoints (`cache_control`): Claude
// Code's system prompt and tools use up to two, so the conversation gets the other two, and this module owns them.

import { isWireBlock, type WireBlock, type WireMessage } from "./native-protocol.ts";

const HOUR_BREAKPOINT = { type: "ephemeral", ttl: "1h" } as const;

/** `value` without a `cache_control` at any depth. For content Claude Code made: a tool call's input may have one. */
export function withoutCacheControl(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(withoutCacheControl);
	if (!isWireBlock(value)) return value;
	const output: WireBlock = {};
	for (const [key, child] of Object.entries(value)) {
		if (key !== "cache_control") output[key] = withoutCacheControl(child);
	}
	return output;
}

/** Takes the breakpoints off `blocks` themselves, not what is in them: that is the model's or a tool's own data. */
function clearBreakpoints(blocks: readonly unknown[]): void {
	for (const block of blocks) if (isWireBlock(block)) delete block.cache_control;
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

/** Marks only the end of the request's system prompt, in place. */
export function markSystemPromptEnd(system: unknown): void {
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
export function markConversationBreakpoints(messages: readonly WireMessage[]): void {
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
	// Never a trailing system message: a date reminder moves to the new end with the next turn, so a breakpoint on it
	// would cache a prefix no later request has.
	const finalIndex = messages.findLastIndex(({ role }) => role !== "system");
	for (const message of messages.slice(finalIndex + 1)) message.content = withoutCacheControl(message.content);
	const final = messages[finalIndex];
	if (final !== undefined) markMessageEnd(final);
}
