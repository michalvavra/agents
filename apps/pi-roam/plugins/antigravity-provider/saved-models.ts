// The models agy listed last, kept as a file in Pi's cache folder. The catalog starts with them after an apply or a
// restart: until its first check ends, a provider without models would refuse the turns under way. Only a cache: a file
// that can't be read, or is of another shape, counts as none, and the next check writes it anew.

import fs from "node:fs/promises";
import path from "node:path";
import { arr, checkValue, EpochMs, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
import { AGY_LEVELS } from "./agy-models.ts";

/** A list of agy's models (`AgyModel`), and when agy gave it. */
export const SavedAgyModels = obj({
	models: arr(obj({ id: str({ min: 1 }), name: str(), levels: arr(oneOf(...AGY_LEVELS)) }), { min: 1 }),
	refreshedAt: EpochMs,
});
export type SavedAgyModels = Static<typeof SavedAgyModels>;

/** The file with the last list. Its one owner, the catalog, reads and writes one at a time. */
export class SavedModelsFile {
	readonly #file: string;

	/** The file in `folder`, which is made when it is first written. */
	constructor(folder: string) {
		this.#file = path.join(folder, "models.json");
	}

	/** The list saved last; `undefined` when there is none. Never rejects. */
	async read(): Promise<SavedAgyModels | undefined> {
		try {
			const saved: unknown = JSON.parse(await fs.readFile(this.#file, "utf8"));
			// `checkValue` answers what is wrong with it, so nothing proves the shape to TypeScript.
			return checkValue(SavedAgyModels, saved) === undefined ? (saved as SavedAgyModels) : undefined;
		} catch {
			return undefined;
		}
	}

	/** Saves `list` whole: a reader never sees half of it. */
	async write(list: SavedAgyModels): Promise<void> {
		await fs.mkdir(path.dirname(this.#file), { recursive: true, mode: 0o700 });
		const next = `${this.#file}.next`;
		await fs.writeFile(next, JSON.stringify(list), { mode: 0o600 });
		await fs.rename(next, this.#file);
	}

	/** Forgets the list. */
	async remove(): Promise<void> {
		await fs.rm(this.#file, { force: true });
	}
}
