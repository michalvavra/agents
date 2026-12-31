// A value kept in a cache file: the last one comes back, and a broken file is none. With real files.

import "./test-home.ts";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { arr, num, obj } from "@earendil-works/pi-roam/v1";
import { JsonCacheFile, storedAs } from "./json-cache-file.ts";

async function cacheFile(t: TestContext) {
	const root = await mkdtemp(join(tmpdir(), "json-cache-file-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const folder = join(root, "plugin");
	const path = join(folder, "value.json");
	const file = new JsonCacheFile(path, (stored) => (typeof stored === "number" ? stored : undefined));
	return { folder, path, file };
}

it("reads what was written last, and nothing before the first or once it is removed", async (t) => {
	const { folder, path, file } = await cacheFile(t);
	assert.equal(await file.read(), undefined);
	await file.remove();
	await file.write(1);
	await file.write(2);
	assert.equal(await file.read(), 2);
	assert.deepEqual(await readdir(folder), ["value.json"]);
	if (process.platform !== "win32") assert.equal((await stat(path)).mode & 0o777, 0o600);
	await file.remove();
	assert.equal(await file.read(), undefined);
});

it("takes a broken file, or one of something else, for none", async (t) => {
	const { path, file } = await cacheFile(t);
	await file.write(1);
	for (const text of ["", "{", '"text"', "null"]) {
		await writeFile(path, text);
		assert.equal(await file.read(), undefined, text);
	}
});

it("writes and removes in the order asked for", async (t) => {
	const { file } = await cacheFile(t);
	await Promise.all([file.write(1), file.remove()]);
	assert.equal(await file.read(), undefined);
	await Promise.all([file.write(1), file.remove(), file.write(2)]);
	assert.equal(await file.read(), 2);
});

it("leaves nothing beside the file when a write fails, and writes the next one", async (t) => {
	const { folder, path, file } = await cacheFile(t);
	// A folder in the file's place: the new file can't be renamed over it.
	await mkdir(path, { recursive: true });
	await assert.rejects(file.write(1));
	assert.deepEqual(await readdir(folder), ["value.json"]);
	await rm(path, { recursive: true });
	await file.write(2);
	assert.equal(await file.read(), 2);
});

describe("a value of a schema", () => {
	const SCHEMA = arr(obj({ at: num() }));

	it("comes back as last written, with nothing left beside it", async (t) => {
		const { folder, path } = await cacheFile(t);
		const saved = new JsonCacheFile(path, storedAs(SCHEMA));
		assert.equal(await saved.read(), undefined);
		await Promise.all([saved.write([{ at: 1 }]), saved.write([{ at: 2 }])]);
		assert.deepEqual(await new JsonCacheFile(path, storedAs(SCHEMA)).read(), [{ at: 2 }]);
		assert.deepEqual(await readdir(folder), ["value.json"]);
	});

	it("is none when its file is broken or of another shape", async (t) => {
		const { path } = await cacheFile(t);
		const saved = new JsonCacheFile(path, storedAs(SCHEMA));
		await saved.write([{ at: 1 }]);
		await writeFile(path, '[{"at":');
		assert.equal(await saved.read(), undefined);
		await writeFile(path, '[{"when":1}]');
		assert.equal(await saved.read(), undefined);
	});
});
