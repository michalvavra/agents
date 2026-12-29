// Token usage of one stream call. agy counts from the start of its turn, and one turn spans several stream calls (each
// tool call of Pi Roam's ends one), so a call's own usage is what was added since the last. Where agy gives no counts,
// they are estimated from the texts.

import type { Usage } from "@earendil-works/pi-roam/v1/worker";
import type { AcpPromptUsage } from "./acp-updates.ts";

/** The usage of an agy session, handed out per stream call. */
export class TurnUsage {
	#turn: AcpPromptUsage | undefined;
	#given: AcpPromptUsage = {};
	#contextTokens: number | undefined;

	/** A new prompt: agy counts from zero again. */
	begin(): void {
		this.#turn = undefined;
		this.#given = {};
	}

	/** A usage update: the tokens now in the context, and the turn's counts so far. */
	update(contextTokens: number, turn: AcpPromptUsage | undefined): void {
		this.#contextTokens = contextTokens;
		if (turn !== undefined) this.#turn = turn;
	}

	/**
	 * Adds to `usage` what the turn used since the last call; `final` is the finished turn's own count. Its total is
	 * the context's size, which is what Pi Roam compacts by. False when agy gave no counts.
	 */
	addTo(usage: Usage, final?: AcpPromptUsage): boolean {
		const turn = final ?? this.#turn;
		if (turn === undefined) return false;
		const given = this.#given;
		const since = (count: Exclude<keyof AcpPromptUsage, "totalTokens">) =>
			Math.max(0, (turn[count] ?? 0) - (given[count] ?? 0));
		usage.input += since("inputTokens");
		usage.output += since("outputTokens");
		usage.reasoning = (usage.reasoning ?? 0) + since("reasoningTokens");
		usage.cacheRead += since("cacheReadTokens");
		usage.cacheWrite += since("cacheWriteTokens");
		usage.totalTokens = this.#contextTokens ?? usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
		this.#given = turn;
		return true;
	}
}

/** The texts of one prompt and its answer, as far as an estimate counts them. */
type EstimatedTexts = { readonly prompt: string; readonly text: string; readonly thinking: string };

/** Roughly how many tokens `text` has: its words and signs. */
function estimateTokenCount(text: string): number {
	return text.match(/\w+|[^\s\w]/g)?.length ?? 0;
}

/** Adds an estimate of what `texts` used to `usage`. */
export function addEstimatedUsage(usage: Usage, { prompt, text, thinking }: EstimatedTexts): void {
	const input = estimateTokenCount(prompt);
	const reasoning = estimateTokenCount(thinking);
	const output = estimateTokenCount(text) + reasoning;
	usage.input += input;
	usage.output += output;
	usage.reasoning = (usage.reasoning ?? 0) + reasoning;
	usage.totalTokens += input + output;
}
