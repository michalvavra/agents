const TOKEN_REGEX = /\w+|[^\s\w]/g;

export interface EstimatedUsage {
	inputTokens: number;
	outputTokens: number;
	reasoningTokens: number;
	totalTokens: number;
}

export function estimateTokens(text: string): number {
	if (!text) return 0;
	const matches = text.match(TOKEN_REGEX);
	return matches ? matches.length : 0;
}

/** Fallback token estimate when ACP omits real usage counters. */
export function synthesizeUsage(prompt: string, text: string, thought: string): EstimatedUsage {
	const inputTokens = estimateTokens(prompt);
	const reasoningTokens = estimateTokens(thought);
	const textTokens = estimateTokens(text);
	const outputTokens = textTokens + reasoningTokens;
	return {
		inputTokens,
		outputTokens,
		reasoningTokens,
		totalTokens: inputTokens + outputTokens,
	};
}
