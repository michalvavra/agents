// What a saved catalog's file has to hold: anything else counts as none, so the catalog starts as without one.

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type SavedClaudeCatalog, savedCatalogFile } from "../saved-catalog.ts";
import { testFolder } from "./claude-fixture.ts";

const ROW = { value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus", description: "Capable" };
const CATALOG: SavedClaudeCatalog = { rows: [ROW], refreshedAt: ids.epochMs(1000), plan: "max", planTier: "max_20x" };

describe("the saved catalog", () => {
	it("is read as it was written, in the plugin's own cache folder", async (t) => {
		const file = savedCatalogFile(await testFolder(t));
		assert.equal(await file.read(), undefined);
		await file.write(CATALOG);
		assert.deepEqual(await file.read(), CATALOG);
	});

	it("is none for a file of another shape, and leaves out rows that name no model", async (t) => {
		const folder = await testFolder(t);
		const file = savedCatalogFile(folder);
		await file.write(CATALOG);
		const path = join(folder, "michalvavra.claude-code-provider", "catalog.json");
		for (const stored of [
			null,
			[],
			{ rows: "none", refreshedAt: 1000 },
			{ ...CATALOG, refreshedAt: "yesterday" },
			{ ...CATALOG, plan: 20 },
			{ ...CATALOG, rows: [] },
			{ ...CATALOG, rows: [{ value: 1 }] },
		]) {
			await writeFile(path, JSON.stringify(stored));
			assert.equal(await file.read(), undefined, JSON.stringify(stored));
		}
		await writeFile(path, JSON.stringify({ ...CATALOG, rows: [{ value: 1 }, ROW] }));
		assert.deepEqual(await file.read(), CATALOG);
	});
});
