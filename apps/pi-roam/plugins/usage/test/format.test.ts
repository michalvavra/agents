import assert from "node:assert/strict";
import { test } from "node:test";
import type { UsageWindow } from "../contract.ts";
import { alarmOf, count, dollars, duration, highestUse, money, orderWindows, paceOf, share } from "../format.ts";

const HOUR = 3_600_000;

test("writes durations, money, counts and shares short", () => {
	assert.equal(duration(5 * 24 * HOUR + 16 * HOUR), "5d 16h");
	assert.equal(duration(4 * HOUR + 32 * 60_000), "4h 32m");
	assert.equal(duration(30_000), "1m");
	assert.equal(money({ remaining: 28.45, currency: "USD" }, "en"), "$28.45");
	assert.equal(dollars(1104.02, "en"), "$1,104");
	assert.equal(dollars(3.267, "en"), "$3.27");
	assert.equal(count(2786, "en"), "2,786");
	assert.equal(count(738_835_767, "en"), "738.8M");
	assert.equal(share(1, 1000), "<1%");
	assert.equal(share(0, 0), "0%");
});

test("a window's pace, and when its use is alarming", () => {
	const now = Date.UTC(2026, 11, 29, 12);
	const window = { usedPercent: 60, resetsAt: now + 3 * HOUR, windowMs: 5 * HOUR } as const;
	const pace = paceOf(window as never, now);
	assert.deepEqual(pace, { elapsed: 40, left: 3 * HOUR, fast: true });
	assert.equal(alarmOf(60, pace), "warning");
	assert.equal(alarmOf(5, { elapsed: 1, left: 1, fast: true }), "neutral", "a week that has just begun is no alarm");
	assert.equal(alarmOf(80, undefined), "warning");
	assert.equal(alarmOf(97, undefined), "negative");
	assert.equal(paceOf({ usedPercent: 1 }, now), undefined);
});

test("a model's shortest window comes first, models as the source orders them", () => {
	const window = (name: string, period: string, hours: number): UsageWindow => ({
		id: `${name}:${period}`,
		name,
		period,
		usedPercent: hours / 10,
		windowMs: hours * HOUR,
	});
	const given = [window("Gemini", "7d", 168), window("Gemini", "5h", 5), window("Claude & GPT", "7d", 168)];
	assert.deepEqual(
		orderWindows(given).map(({ id }) => id),
		["Gemini:5h", "Gemini:7d", "Claude & GPT:7d"],
	);
	assert.equal(highestUse([{ id: "a", title: "A", windows: given, checkedAt: 0 as never }]), 16.8);
	assert.equal(highestUse([]), undefined);
});
