// The models agy listed last, kept as a file in Pi's cache folder. The catalog starts with them after an apply or a
// restart: until its first check ends, a provider without models would refuse the turns under way. Only a cache: a file
// that can't be read, or is of another shape, counts as none, and the next check writes it anew.

import { join } from "node:path";
import { arr, checkValue, EpochMs, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
import { JsonCacheFile } from "../../shared/json-cache-file.ts";
import { AGY_LEVELS } from "./agy-models.ts";
import { antigravityProviderPlugin } from "./plugin.ts";

/** A list of agy's models (`AgyModel`), and when agy gave it. */
export const SavedAgyModels = obj({
	models: arr(obj({ id: str({ min: 1 }), name: str(), levels: arr(oneOf(...AGY_LEVELS)) }), { min: 1 }),
	refreshedAt: EpochMs,
});
export type SavedAgyModels = Static<typeof SavedAgyModels>;

/** The list in what was stored; `undefined` when it is none. */
function savedModelsOf(stored: unknown): SavedAgyModels | undefined {
	// `checkValue` answers what is wrong with it, so nothing proves the shape to TypeScript.
	return checkValue(SavedAgyModels, stored) === undefined ? (stored as SavedAgyModels) : undefined;
}

/** The file with the last list, in Pi's cache folder. */
export function savedModelsFile(cacheDir: string): JsonCacheFile<SavedAgyModels> {
	return new JsonCacheFile(join(cacheDir, antigravityProviderPlugin.id("catalog"), "models.json"), savedModelsOf);
}
