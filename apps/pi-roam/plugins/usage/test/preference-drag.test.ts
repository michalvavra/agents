// Where a dragged row lands, from the heights of what is drawn. Pure.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rowDropAt, type TierSpan } from "../preference-drag.ts";

/** "a" and "b" to use, nothing to ask for, "c" to avoid. */
const TIERS: readonly TierSpan[] = [
	{
		tier: "use",
		top: 0,
		bottom: 100,
		rows: [
			{ key: "a", top: 20, bottom: 60 },
			{ key: "b", top: 60, bottom: 100 },
		],
	},
	{ tier: "ask", top: 100, bottom: 140, rows: [] },
	{ tier: "avoid", top: 140, bottom: 200, rows: [{ key: "c", top: 160, bottom: 200 }] },
];

describe("a dragged row", () => {
	it("lands before the first row whose middle is below it, or after the last", () => {
		assert.deepEqual(rowDropAt(TIERS, "c", 30), { tier: "use", before: "a" });
		assert.deepEqual(rowDropAt(TIERS, "c", 70), { tier: "use", before: "b" });
		assert.deepEqual(rowDropAt(TIERS, "c", 95), { tier: "use", before: null });
	});

	it("lands in an empty tier, and in the nearest one beyond the list", () => {
		assert.deepEqual(rowDropAt(TIERS, "a", 120), { tier: "ask", before: null });
		assert.deepEqual(rowDropAt(TIERS, "b", -50), { tier: "use", before: "a" });
		assert.deepEqual(rowDropAt(TIERS, "a", 900), { tier: "avoid", before: null });
	});

	it("lands nowhere while it is over its own place", () => {
		assert.equal(rowDropAt(TIERS, "a", 30), undefined);
		assert.equal(rowDropAt(TIERS, "a", 65), undefined, "before the row after it");
		assert.equal(rowDropAt(TIERS, "c", 190), undefined);
	});
});
