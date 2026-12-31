// How numbers, times and shares are written, how limits are ordered and coloured, and what some use cost: paid apart from
// what a subscription covers, and what had no price.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { messages } from "../messages.ts";
import { usageLimit } from "../sources.ts";
import {
	formatCount,
	formatCredit,
	formatDollars,
	formatDuration,
	formatShare,
	limitAlarm,
	limitPace,
	orderLimits,
	usageCost,
} from "../usage-format.ts";

const HOUR = 3_600_000;

describe("figures", () => {
	it("writes durations in their two largest units", () => {
		assert.deepEqual([5 * 24 * HOUR + 16 * HOUR, 4 * HOUR + 32 * 60_000, 30_000].map(formatDuration), [
			"5d 16h",
			"4h 32m",
			"1m",
		]);
	});

	it("writes money with cents where they matter, also in a currency nobody knows", () => {
		assert.equal(formatCredit({ remaining: 28.45, currency: "USD" }, "en"), "$28.45");
		assert.equal(formatCredit({ remaining: 3, currency: "credits" }, "en"), "3.00 credits");
		assert.deepEqual(
			[1104.02, 3.267, 0].map((value) => formatDollars(value, "en")),
			["$1,104", "$3.27", "$0"],
		);
	});

	it("writes counts short from ten thousand on, and shares whole", () => {
		assert.deepEqual(
			[2786, 738_835_767].map((value) => formatCount(value, "en")),
			["2,786", "738.8M"],
		);
		assert.deepEqual([formatShare(1, 1000), formatShare(18, 100), formatShare(0, 0)], ["<1%", "18%", "0%"]);
	});
});

describe("limits", () => {
	it("compares what is used with the time passed", () => {
		const now = Date.UTC(2026, 11, 29, 12);
		// The brand only marks milliseconds since the epoch.
		const resetsAt = (now + 3 * HOUR) as EpochMs;
		assert.deepEqual(limitPace({ usedPercent: 60, resetsAt, windowMs: 5 * HOUR }, now), {
			elapsed: 40,
			left: 3 * HOUR,
			fast: true,
		});
		assert.equal(limitPace({ usedPercent: 1 }, now), undefined, "nothing to compare with");
	});

	it("alarms when nearly used up, or on the way there", () => {
		const pace = (elapsed: number, fast: boolean) => ({ elapsed, left: 1, fast });
		assert.equal(limitAlarm(5, pace(1, true)), "neutral", "a week that has just begun is no alarm");
		assert.equal(limitAlarm(60, pace(70, false)), "neutral");
		assert.equal(limitAlarm(60, pace(40, true)), "warning");
		assert.equal(limitAlarm(80), "warning");
		assert.equal(limitAlarm(97), "negative");
	});

	it("orders a model's shortest window first, models as the source orders them", () => {
		const given = [usageLimit("Gemini", 168, 16.8), usageLimit("Gemini", 5, 0.5), usageLimit("Claude", 168, 3)];
		assert.deepEqual(
			orderLimits(given).map(({ id }) => id),
			["Gemini:5h", "Gemini:7d", "Claude:7d"],
		);
	});

	it("brings a source's figures into range and leaves out a reset it doesn't know", () => {
		const at = new Date(Date.UTC(2027, 0, 1));
		assert.deepEqual(usageLimit("Gemini", 5, 120, at), {
			id: "Gemini:5h",
			name: "Gemini",
			period: "5h",
			usedPercent: 100,
			windowMs: 5 * HOUR,
			resetsAt: at.getTime(),
		});
		assert.deepEqual(usageLimit("Gemini", 168, -1, new Date(Number.NaN)), {
			id: "Gemini:7d",
			name: "Gemini",
			period: "7d",
			usedPercent: 0,
			windowMs: 168 * HOUR,
		});
	});
});

const cost = (paid: number, covered: number, unpriced = 0) =>
	usageCost({ sessions: 1, answers: 4, tokens: 0, cached: 0, paid, covered, unpriced }, messages, "en");

describe("a cost", () => {
	it("marks what a subscription covers, and only that", () => {
		assert.deepEqual(cost(2, 0), { text: "$2.00", lines: [["Paid", "$2.00"]] });
		assert.deepEqual(cost(2, 3), {
			text: "$5.00*",
			lines: [
				["Paid", "$2.00"],
				["On subscription", "$3.00*"],
			],
		});
	});

	it("says how many answers had no price", () => {
		assert.deepEqual(cost(0, 0, 4), { text: "—", lines: [], note: "No price reported" });
		assert.equal(cost(1, 0, 3).note, "3 answers had no price");
	});
});
