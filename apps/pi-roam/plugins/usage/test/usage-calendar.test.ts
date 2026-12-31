// The calendar's days, and where the arrow keys go.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calendarStep, usageCalendar } from "../usage-calendar.ts";

describe("the calendar", () => {
	it("is 90 days in weeks from Monday, ending today", () => {
		const { cells, months, weeks } = usageCalendar("2026-12-29", []);
		assert.equal(cells.length, 90);
		assert.deepEqual(cells[0], { day: "2026-10-01", week: 0, weekday: 3, used: undefined });
		assert.deepEqual(cells.at(-1), { day: "2026-12-29", week: 13, weekday: 1, used: undefined });
		assert.equal(weeks, 14);
		assert.deepEqual(months, [
			{ day: "2026-10-01", week: 0 },
			{ day: "2026-11-01", week: 4 },
			{ day: "2026-12-01", week: 9 },
		]);
	});

	it("moves a day up and down and a week sideways, stopping at both ends", () => {
		const from = (cell: number) =>
			["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter"].map((key) => calendarStep(key, cell, 90));
		assert.deepEqual(from(40), [39, 41, 33, 47, undefined]);
		assert.deepEqual(from(0), [0, 1, 0, 7, undefined]);
		assert.deepEqual(from(89), [88, 89, 82, 89, undefined]);
	});
});
