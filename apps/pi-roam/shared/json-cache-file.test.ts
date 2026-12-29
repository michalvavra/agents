import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { JsonCacheFile } from "./json-cache-file.ts";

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
