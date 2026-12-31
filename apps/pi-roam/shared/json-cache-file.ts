// A value a plugin keeps as JSON in Pi's cache folder, for a start before it can be asked for anew. Only a cache: a file
// that can't be read, or holds something else, counts as none.

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { checkValue, type Schema, type Static } from "@earendil-works/pi-roam/v1";

/** One such file. Writes and removals run one at a time, in the order they were asked for. */
export class JsonCacheFile<T> {
	readonly #path: string;
	readonly #parse: (stored: unknown) => T | undefined;
	/** The last change asked for; settled once it and those before it are done, whether they failed or not. */
	#lastChange: Promise<void> = Promise.resolve();

	/** The file at `path`; `parse` answers the value in what was stored, `undefined` when it is none. */
	constructor(path: string, parse: (stored: unknown) => T | undefined) {
		this.#path = path;
		this.#parse = parse;
	}

	/** The value written last; `undefined` without a usable one. Never rejects. */
	async read(): Promise<T | undefined> {
		try {
			return this.#parse(JSON.parse(await readFile(this.#path, "utf8")));
		} catch {
			return undefined;
		}
	}

	/** Writes `value`, whole: a reader never sees half of it. Makes the folder, for this user alone. */
	write(value: T): Promise<void> {
		return this.#change(async () => {
			await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
			const next = `${this.#path}.next`;
			try {
				await writeFile(next, JSON.stringify(value), { mode: 0o600 });
				await rename(next, this.#path);
			} finally {
				await rm(next, { force: true });
			}
		});
	}

	/** Forgets the value. */
	remove(): Promise<void> {
		return this.#change(() => rm(this.#path, { force: true }));
	}

	#change(change: () => Promise<void>): Promise<void> {
		const changed = this.#lastChange.then(change);
		// The caller gets the failure; the next change must run anyway.
		this.#lastChange = changed.catch(() => {});
		return changed;
	}
}

/** A `parse` for `JsonCacheFile`: answers what was stored when it is of `schema`, else `undefined`. */
export function storedAs<S extends Schema>(schema: S): (stored: unknown) => Static<S> | undefined {
	// `checkValue` answers what is wrong with it, so nothing proves the shape to TypeScript.
	return (stored) => (checkValue(schema, stored) === undefined ? (stored as Static<S>) : undefined);
}
