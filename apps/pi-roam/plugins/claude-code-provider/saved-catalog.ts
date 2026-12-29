// The model catalog Claude Code listed last, kept as a file in Pi's cache folder. The live catalog starts with it after
// an apply or a restart: the built-in fallback models lack the newest ones, and Pi ends a turn whose model isn't listed.
// It holds Claude Code's own rows, so prices and limits are always pi-ai's of today, and the plan, but not the account.

import { join } from "node:path";
import { arr, checkValue, EpochMs, obj, opt, type Static, str, unknown } from "@earendil-works/pi-roam/v1";
import { JsonCacheFile } from "../../shared/json-cache-file.ts";
import { type ClaudeCatalogRow, claudeCatalogRowOf } from "./claude-models.ts";
import { claudeCodeProviderPlugin } from "./plugin.ts";

const StoredCatalog = obj({
	rows: arr(unknown()),
	refreshedAt: EpochMs,
	plan: opt(str()),
	planTier: opt(str()),
});

/** A catalog Claude Code listed: its rows, when, and the subscription it was for. */
export type SavedClaudeCatalog = Omit<Static<typeof StoredCatalog>, "rows"> & {
	readonly rows: readonly ClaudeCatalogRow[];
};

/** The catalog in what was `stored`; `undefined` for anything else, or without a usable row. */
function savedCatalogOf(stored: unknown): SavedClaudeCatalog | undefined {
	if (checkValue(StoredCatalog, stored) !== undefined) return undefined;
	// Checked; each row is checked next.
	const catalog = stored as Static<typeof StoredCatalog>;
	const rows = catalog.rows.flatMap((row) => claudeCatalogRowOf(row) ?? []);
	return rows.length === 0 ? undefined : { ...catalog, rows };
}

/** The saved catalog's file under Pi's `cacheDir`. */
export function savedCatalogFile(cacheDir: string): JsonCacheFile<SavedClaudeCatalog> {
	return new JsonCacheFile(join(cacheDir, claudeCodeProviderPlugin.name, "catalog.json"), savedCatalogOf);
}
