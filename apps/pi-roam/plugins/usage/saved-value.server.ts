// A value kept in Pi's cache folder, so the page has figures at once after a restart while new ones are read. Written
// beside, then renamed over, as Pi Roam's saved model catalogs are: a reader never sees half a file. A file that can't be
// read, or is of an older shape, counts as none: everything here can be read again.

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { checkValue, type Schema, type Static } from "@earendil-works/pi-roam/v1";

export class SavedValue<S extends Schema> {
	readonly #path: string;
	readonly #schema: S;
	/** The write under way and those behind it: one at a time, in order. */
	#writes: Promise<void> = Promise.resolve();

	constructor(path: string, schema: S) {
		this.#path = path;
		this.#schema = schema;
	}

	async read(): Promise<Static<S> | undefined> {
		try {
			const value: unknown = JSON.parse(await readFile(this.#path, "utf8"));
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
		this.#writes = write.catch(() => {});
		return write;
	}
}
