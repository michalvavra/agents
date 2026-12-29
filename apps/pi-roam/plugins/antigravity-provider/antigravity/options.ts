// Applies a provider's model and effort select options to an open session.

import type { Api, Model } from "@earendil-works/pi-roam/v1/worker";
import type { AcpAdapter, AcpStreamOptions } from "./adapter.ts";
import type { AcpClient, AcpConfigOption } from "./client.ts";

/**
 * Sets the model option, re-reads the session's config options (a model without effort drops the effort option, and
 * setting it then fails), then sets the effort option when the model still offers it.
 */
export async function applyModelOptions(
	adapter: AcpAdapter,
	client: AcpClient,
	acpSessionId: string,
	configOptions: AcpConfigOption[],
	model: Model<Api>,
	options: AcpStreamOptions,
): Promise<AcpConfigOption[]> {
	let current = configOptions;
	const modelChoice = adapter.modelOption(model);
	if (supportsChoice(current, modelChoice.id, modelChoice.value)) {
		const updated = await client.setConfigOption(acpSessionId, modelChoice.id, modelChoice.value);
		// An empty list means the agent gave no option details: keep what we knew.
		if (updated !== undefined && updated.length > 0) current = updated;
	}
	const effortChoice = adapter.effortOption(model, options);
	if (effortChoice !== undefined && supportsChoice(current, effortChoice.id, effortChoice.value)) {
		const updated = await client.setConfigOption(acpSessionId, effortChoice.id, effortChoice.value);
		if (updated !== undefined && updated.length > 0) current = updated;
	}
	return current;
}

/** Whether `configOptions` offers `id` with `value` (a session that lists no options takes any). */
export function supportsChoice(configOptions: readonly AcpConfigOption[], id: string, value: string): boolean {
	if (configOptions.length === 0) return true;
	const option = configOptions.find((entry) => entry.id === id);
	if (option === undefined) return false;
	if (option.options === undefined || option.options.length === 0) return true;
	return option.options.some((entry) => entry.value === value);
}
