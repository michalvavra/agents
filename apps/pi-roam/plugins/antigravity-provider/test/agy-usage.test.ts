import assert from "node:assert/strict";
import { test } from "node:test";
import { groupName, parseAgyUsage } from "../antigravity/agy-usage.ts";

test("reads agy usage's groups into windows of used percent, reset and length", () => {
	const stdout = JSON.stringify({
		status: "SUCCESS",
		command: {
			data: {
				groups: [
					{
						name: "Gemini Models",
						buckets: [
							{
								id: "gemini-weekly",
								window: "weekly",
								remaining_fraction: 0.98,
								reset_time: "2027-01-05T16:50:22Z",
							},
							{ id: "gemini-5h", window: "5h", remaining_fraction: 0.9, reset_time: "2026-12-29T21:50:22Z" },
						],
					},
					{
						name: "Claude and GPT models",
						buckets: [{ id: "3p-weekly", window: "weekly", remaining_fraction: 0.5 }],
					},
				],
			},
		},
	});
	const windows = parseAgyUsage(stdout);
	assert.deepEqual(
		windows.map((w) => [w.id, w.name, w.period, Math.round(w.usedPercent * 10) / 10]),
		[
			["Gemini:gemini-weekly", "Gemini", "7d", 2],
			["Gemini:gemini-5h", "Gemini", "5h", 10],
			["Claude & GPT:3p-weekly", "Claude & GPT", "7d", 50],
		],
	);
	assert.equal(windows[0]?.windowMs, 7 * 24 * 60 * 60 * 1000);
	assert.equal(windows[0]?.resetsAt, Date.parse("2027-01-05T16:50:22Z"));
	assert.equal(windows[2]?.resetsAt, undefined);
	assert.equal(groupName("Gemini Models"), "Gemini");
	assert.equal(groupName("Claude and GPT models"), "Claude & GPT");
	assert.throws(
		() => parseAgyUsage(JSON.stringify({ status: "ERROR", response: "quota service down" })),
		/quota service down/,
	);
});
