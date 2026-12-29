// A value a plugin keeps as JSON in Pi's cache folder, for a start before it can be asked for anew. Only a cache: a file
// that can't be read, or holds something else, counts as none.

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** One such file. Its owner writes and removes one at a time. */
export class JsonCacheFile<T> {
	readonly #path: string;
	readonly #parse: (stored: unknown) => T | undefined;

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
	async write(value: T): Promise<void> {
		await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
		const next = `${this.#path}.next`;
		await writeFile(next, JSON.stringify(value), { mode: 0o600 });
		await rename(next, this.#path);
	}

	/** Forgets the value. */
	async remove(): Promise<void> {
		await rm(this.#path, { force: true });
	}
}
