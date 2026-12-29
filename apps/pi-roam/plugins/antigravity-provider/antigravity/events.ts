export type MappedUpdate =
	| { kind: "text"; delta: string }
	| { kind: "thought"; delta: string }
	| { kind: "usage"; used: number; turn?: AcpPromptUsage }
	| { kind: "replay_user" }
	| null;

function stringField(value: unknown): string | undefined {
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function chunkText(content: unknown): string {
	if (typeof content !== "object" || content === null) return "";
	const c = content as Record<string, unknown>;
	return c.type === "text" && typeof c.text === "string" ? c.text : "";
}

export function mapUpdate(update: unknown): MappedUpdate {
	if (typeof update !== "object" || update === null) return null;
	const u = update as Record<string, unknown>;
	const kind = stringField(u.sessionUpdate);
	if (!kind) return null;
	switch (kind) {
		case "agent_message_chunk": {
			const delta = chunkText(u.content);
			return delta ? { kind: "text", delta } : null;
		}
		case "agent_thought_chunk": {
			const delta = chunkText(u.content);
			return delta ? { kind: "thought", delta } : null;
		}
		case "user_message_chunk":
			return { kind: "replay_user" };
		case "usage_update": {
			const used = u.used;
			if (typeof used !== "number" || !Number.isSafeInteger(used) || used <= 0) return null;
			// agy's own extension: the counts of the turn so far.
			const meta = u._meta as { antigravity?: { turnUsage?: unknown } } | undefined;
			return { kind: "usage", used, turn: extractPromptUsage({ usage: meta?.antigravity?.turnUsage }) };
		}
		default:
			return null;
	}
}

export interface AcpPromptUsage {
	inputTokens?: number;
	outputTokens?: number;
	reasoningTokens?: number;
	cacheReadTokens?: number;
	cacheWriteTokens?: number;
	totalTokens?: number;
}

function finiteNonNeg(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function extractPromptUsage(result: unknown): AcpPromptUsage | undefined {
	if (typeof result !== "object" || result === null) return undefined;
	const r = result as Record<string, unknown>;
	const u = (typeof r.usage === "object" && r.usage !== null ? r.usage : undefined) as
		| Record<string, unknown>
		| undefined;
	if (!u) return undefined;
	const inputTokens = finiteNonNeg(u.inputTokens ?? u.input_tokens);
	const outputTokens = finiteNonNeg(u.outputTokens ?? u.output_tokens);
	const reasoningTokens = finiteNonNeg(u.reasoningTokens ?? u.thoughtTokens ?? u.thinking_tokens);
	const cacheReadTokens = finiteNonNeg(u.cachedReadTokens ?? u.cacheReadTokens ?? u.cache_read_input_tokens);
	const cacheWriteTokens = finiteNonNeg(u.cachedWriteTokens ?? u.cacheWriteTokens ?? u.cache_write_input_tokens);
	const totalTokens = finiteNonNeg(u.totalTokens ?? u.total_tokens);
	if (
		inputTokens === undefined &&
		outputTokens === undefined &&
		reasoningTokens === undefined &&
		totalTokens === undefined
	) {
		return undefined;
	}
	return { inputTokens, outputTokens, reasoningTokens, cacheReadTokens, cacheWriteTokens, totalTokens };
}
