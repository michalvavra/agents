// What an answer would cost at its maker's API prices, for answers that came without a price: some providers run other
// makers' models and report none. The prices are those Pi Roam ships for these makers, so they change with its updates.

import { type AnyModel, calculateCost, loadProvider } from "@earendil-works/pi-roam/v1/server";

/** The makers whose price lists are looked through, by Pi Roam's provider ids. */
const MAKERS = ["google", "anthropic", "openai"] as const;

/** An answer's tokens by kind. */
export type AnswerTokens = {
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	/** Of `cacheWrite`, those kept for an hour, which cost more. */
	readonly cacheWrite1h: number;
};

/** The dollars `model` asks for `use`; 0: no maker lists it. */
export type AnswerPrice = (model: string, use: AnswerTokens) => number;

/** Loads the makers' price lists. */
export async function loadListPrices(): Promise<AnswerPrice> {
	const models = new Map<string, AnyModel>();
	for (const maker of MAKERS) {
		const provider = await loadProvider(maker);
		// The first maker to list a model is its own.
		for (const model of provider?.getModels() ?? []) if (!models.has(model.id)) models.set(model.id, model);
	}
	return (id, use) => {
		const model = models.get(id);
		if (model === undefined) return 0;
		const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
		const totalTokens = use.input + use.output + use.cacheRead + use.cacheWrite;
		return calculateCost(model, { ...use, totalTokens, cost }).total;
	};
}
