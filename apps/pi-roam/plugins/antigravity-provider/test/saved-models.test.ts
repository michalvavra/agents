// The saved list of models: a file in a folder of the case's.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { savedModelsFile } from "../saved-models.ts";
import { caseFolder } from "./agy-test-run.ts";

/** Its place in the cache folder: another would lose the list at the update. */
const FOLDER = "michalvavra.antigravity-provider.catalog";

const LIST = {
	models: [{ id: "gemini-x", name: "Gemini X", levels: ["low", "high"] as ("low" | "high")[] }],
	refreshedAt: ids.epochMs(5),
};

describe("the saved models", () => {
	it("are read as they were written, and gone once removed", async (t) => {
		const cacheDir = caseFolder(t);
		const folder = path.join(cacheDir, FOLDER);
		const saved = savedModelsFile(cacheDir);
		assert.equal(await saved.read(), undefined);
		await saved.remove();
		await saved.write(LIST);
		assert.deepEqual(await saved.read(), LIST);
		assert.deepEqual(fs.readdirSync(folder), ["models.json"]);
		await saved.remove();
		assert.equal(await saved.read(), undefined);
	});

	it("count as none when the file is no list of models", async (t) => {
		const cacheDir = caseFolder(t);
		const saved = savedModelsFile(cacheDir);
		await saved.write(LIST);
		for (const text of ["{", "[]", '{"models":[],"refreshedAt":5}', '{"models":[{"id":"a"}],"refreshedAt":5}']) {
			fs.writeFileSync(path.join(cacheDir, FOLDER, "models.json"), text);
			assert.equal(await saved.read(), undefined, text);
		}
	});
});
