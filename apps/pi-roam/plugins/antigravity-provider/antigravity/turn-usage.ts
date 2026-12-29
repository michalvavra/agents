// Token usage of one stream call. agy counts from the start of its turn, and one turn spans several stream calls (each
// tool call of Pi Roam's ends one), so a call's own usage is what was added since the last.

import type { AssistantMessage } from "@earendil-works/pi-roam/v1/worker";
import type { AcpPromptUsage } from "./events.ts";

const COUNTS = ["inputTokens", "outputTokens", "reasoningTokens", "cacheReadTokens", "cacheWriteTokens"] as const;

/** The usage of an agy session, handed out per stream call. */
export class TurnUsage {
	#turn: AcpPromptUsage | undefined;
	#given: AcpPromptUsage = {};
	#context: number | undefined;

	/** A new prompt: agy counts from zero again. */
	begin(): void {
		this.#turn = undefined;
		this.#given = {};
	}

	/** A usage update: the tokens now in the context, and the turn's counts so far. */
	update(context: number, turn: AcpPromptUsage | undefined): void {
		this.#context = context;
		if (turn !== undefined) this.#turn = turn;
	}

	/**
	 * Adds to `usage` what the turn used since the last call; `final` is the finished turn's own count. Its total is
	 * the context's size, which is what Pi Roam compacts by. False when agy gave no counts.
	 */
	addTo(usage: AssistantMessage["usage"], final?: AcpPromptUsage): boolean {
		const turn = final ?? this.#turn;
		if (turn === undefined) return false;
		const [input = 0, output = 0, reasoning = 0, cacheRead = 0, cacheWrite = 0] = COUNTS.map((count) =>
			Math.max(0, (turn[count] ?? 0) - (this.#given[count] ?? 0)),
		);
		this.#given = turn;
		usage.input += input;
		usage.output += output;
		usage.reasoning = (usage.reasoning ?? 0) + reasoning;
		usage.cacheRead += cacheRead;
		usage.cacheWrite += cacheWrite;
		usage.totalTokens = this.#context ?? usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
		return true;
	}
}
