// The figures' files in Pi's cache folder: the last value comes back, and a broken file is none.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { arr, num, obj } from "@earendil-works/pi-roam/v1";
import { SavedValue } from "../saved-value.server.ts";

const SCHEMA = arr(obj({ at: num() }));

let folder: string;
let path: string;

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "usage-"));
	path = join(folder, "deep", "value.json");
});
afterEach(() => rm(folder, { recursive: true }));

describe("a saved value", () => {
	it("comes back as last written, with nothing left beside it", async () => {
		const saved = new SavedValue(path, SCHEMA);
		assert.equal(await saved.read(), undefined);
		await Promise.all([saved.write([{ at: 1 }]), saved.write([{ at: 2 }])]);
		assert.deepEqual(await new SavedValue(path, SCHEMA).read(), [{ at: 2 }]);
		assert.deepEqual(await readdir(dirname(path)), ["value.json"]);
	});

	it("is none when its file is broken or of another shape", async () => {
		const saved = new SavedValue(path, SCHEMA);
		await saved.write([{ at: 1 }]);
		await writeFile(path, '[{"at":');
		assert.equal(await saved.read(), undefined);
		await writeFile(path, '[{"when":1}]');
		assert.equal(await saved.read(), undefined);
	});
});
