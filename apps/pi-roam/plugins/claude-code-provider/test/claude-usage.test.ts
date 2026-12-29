// The usage endpoint's answers as the usage plugin's windows, whose ids its saved figures keep. Pure.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseClaudeUsage } from "../claude-usage.ts";

describe("Claude's usage windows", () => {
	it("reads the usage endpoint's limits into windows of used percent, reset and length", () => {
		const windows = parseClaudeUsage({
			limits: [
				{
					kind: "five_hour",
					group: "session",
					percent: 0,
					percent_precise: 0,
					resets_at: "2026-12-29T21:50:22+00:00",
				},
				{
					kind: "weekly_all",
					group: "weekly",
					percent: 10,
					percent_precise: 9.7,
					resets_at: "2026-12-31T13:00:00+00:00",
				},
				{
					kind: "weekly_scoped",
					group: "weekly",
					percent: 5,
					percent_precise: 4.9,
					resets_at: "2026-12-31T13:00:00+00:00",
					scope: { model: { display_name: "Fable" } },
				},
			],
		});
		assert.deepEqual(
			windows.map((w) => [w.name, w.period, w.usedPercent, w.resetsAt, w.windowMs]),
			[
				["Claude", "5h", 0, Date.parse("2026-12-29T21:50:22+00:00"), 5 * 60 * 60 * 1000],
				["Claude", "7d", 9.7, Date.parse("2026-12-31T13:00:00+00:00"), 7 * 24 * 60 * 60 * 1000],
				["Fable", "7d", 4.9, Date.parse("2026-12-31T13:00:00+00:00"), 7 * 24 * 60 * 60 * 1000],
			],
		);
	});

	it("falls back to the plain five-hour and weekly figures", () => {
		const windows = parseClaudeUsage({
			five_hour: { utilization: 20, resets_at: "2026-12-29T21:50:22Z" },
			seven_day: { utilization: 13, resets_at: "2027-01-05T16:50:22Z" },
		});
		assert.deepEqual(
			windows.map((w) => [w.id, w.name, w.period, w.usedPercent]),
			[
				["5h:claude", "Claude", "5h", 20],
				["7d:claude", "Claude", "7d", 13],
			],
		);
	});

	it("leaves out what has no figure and keeps the rest's ids", () => {
		const windows = parseClaudeUsage({ limits: [null, { kind: "odd" }, { kind: "monthly", percent: 120 }] });
		assert.deepEqual(windows, [{ id: "monthly:Claude:2", name: "Claude", period: "limit", usedPercent: 100 }]);
	});
});
