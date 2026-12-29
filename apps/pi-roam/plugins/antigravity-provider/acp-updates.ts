// What `agy acp` reports while it works on a prompt (`session/update`), read into the few updates the transport uses,
// and the token counts it gives. All of it is another program's output, so every field is checked here and only here.

/** Token counts as agy reports them; a count it doesn't give is left out. */
export type AcpPromptUsage = {
	readonly inputTokens?: number;
	readonly outputTokens?: number;
	readonly reasoningTokens?: number;
	readonly cacheReadTokens?: number;
	readonly cacheWriteTokens?: number;
	readonly totalTokens?: number;
};

/** One update of a prompt under way. */
export type AcpUpdate =
	| { readonly kind: "text"; readonly delta: string }
	| { readonly kind: "thought"; readonly delta: string }
	/** `contextTokens`: what the context holds now; `turn`: the turn's counts so far. */
	| { readonly kind: "usage"; readonly contextTokens: number; readonly turn: AcpPromptUsage | undefined };

/** `value`'s fields to look at; none when it is no object. */
export function fieldsOf(value: unknown): Readonly<Record<string, unknown>> {
	// Any object may be read by name: each field stays `unknown`.
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function tokenCount(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Reads token counts under each name ACP agents have used for them; `undefined` when there are none. */
export function readPromptUsage(value: unknown): AcpPromptUsage | undefined {
	const raw = fieldsOf(value);
	const usage = {
		inputTokens: tokenCount(raw.inputTokens ?? raw.input_tokens),
		outputTokens: tokenCount(raw.outputTokens ?? raw.output_tokens),
		reasoningTokens: tokenCount(raw.reasoningTokens ?? raw.thoughtTokens ?? raw.thinking_tokens),
		cacheReadTokens: tokenCount(raw.cachedReadTokens ?? raw.cacheReadTokens ?? raw.cache_read_input_tokens),
		cacheWriteTokens: tokenCount(raw.cachedWriteTokens ?? raw.cacheWriteTokens ?? raw.cache_write_input_tokens),
		totalTokens: tokenCount(raw.totalTokens ?? raw.total_tokens),
	};
	// Cache counts alone say nothing of the turn.
	const counted = [usage.inputTokens, usage.outputTokens, usage.reasoningTokens, usage.totalTokens];
	return counted.some((count) => count !== undefined) ? usage : undefined;
}

/** Reads the `update` of a `session/update`; `undefined` for one the transport has no use for. */
export function readAcpUpdate(value: unknown): AcpUpdate | undefined {
	const update = fieldsOf(value);
	switch (update.sessionUpdate) {
		case "agent_message_chunk":
		case "agent_thought_chunk": {
			const { type, text } = fieldsOf(update.content);
			if (type !== "text" || typeof text !== "string" || text === "") return undefined;
			return { kind: update.sessionUpdate === "agent_message_chunk" ? "text" : "thought", delta: text };
		}
		case "usage_update": {
			const { used } = update;
			if (typeof used !== "number" || !Number.isSafeInteger(used) || used <= 0) return undefined;
			// agy's own extension of ACP.
			const { turnUsage } = fieldsOf(fieldsOf(update._meta).antigravity);
			return { kind: "usage", contextTokens: used, turn: readPromptUsage(turnUsage) };
		}
		default:
			return undefined;
	}
}
