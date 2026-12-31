// A value kept in Pi's cache folder, so the page has figures at once after a restart while new ones are read. Written
// beside, then renamed over, so a reader never sees half a file. A file that can't be read, or is of an older shape,
// counts as none: everything here can be read again.
// Not `shared/json-cache-file.ts`, which does the same: page tests load this plugin's folder alone, where a server facet
// that imports from outside it doesn't build.

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { checkValue, type Schema, type Static } from "@earendil-works/pi-roam/v1";

/** The value of schema `S` kept in the file at `path`. */
export class SavedValue<S extends Schema> {
	readonly #path: string;
	readonly #schema: S;
	/** The write under way and those behind it: one at a time, in order. */
	#writes: Promise<void> = Promise.resolve();

	constructor(path: string, schema: S) {
		this.#path = path;
		this.#schema = schema;
	}

	/** The value last saved; `undefined`: none that is still of this shape. */
	async read(): Promise<Static<S> | undefined> {
		try {
			const value: unknown = JSON.parse(await readFile(this.#path, "utf8"));
			// `checkValue` has just proved the shape; it answers what is wrong, not a type.
			return checkValue(this.#schema, value) === undefined ? (value as Static<S>) : undefined;
		} catch {
			return undefined;
		}
	}

	/** Saves `value` after the writes before it. */
	write(value: Static<S>): Promise<void> {
		const write = this.#writes.then(async () => {
			const next = `${this.#path}.next`;
			await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
			try {
				await writeFile(next, JSON.stringify(value), { mode: 0o600 });
				await rename(next, this.#path);
			} finally {
				await rm(next, { force: true });
			}
		});
		// The caller gets the failure; the next write must run anyway.
		this.#writes = write.catch(() => {});
		return write;
	}
}
