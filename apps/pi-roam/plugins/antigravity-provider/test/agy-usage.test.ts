// `agy usage --json` as the overview's windows: pure.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseAgyUsage, usageGroupName } from "../agy-usage.ts";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

describe("agy's usage", () => {
	it("reads groups into windows of used percent, reset and length", () => {
		const weekly = { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.75 };
		const groups = [
			{
				name: "Gemini Models",
				buckets: [
					{ ...weekly, reset_time: "2027-01-05T16:50:22Z" },
					{ window: "5h", remaining_fraction: 1.5 },
					{ id: "unknown", window: "5h" },
				],
			},
			{
				name: "Claude and GPT models",
				buckets: [{ id: "3p-monthly", window: "monthly", remaining_fraction: 0.5 }],
			},
		];
		assert.deepEqual(parseAgyUsage(JSON.stringify({ status: "SUCCESS", command: { data: { groups } } })), [
			{
				id: "Gemini:gemini-weekly",
				name: "Gemini",
				period: "7d",
				usedPercent: 25,
				resetsAt: Date.parse("2027-01-05T16:50:22Z"),
				windowMs: WEEK_MS,
			},
			{ id: "Gemini:5h", name: "Gemini", period: "5h", usedPercent: 0, windowMs: 5 * 60 * 60 * 1000 },
			{ id: "Claude & GPT:3p-monthly", name: "Claude & GPT", period: "monthly", usedPercent: 50 },
		]);
	});

	it("names groups briefly", () => {
		assert.deepEqual(["Gemini Models", "Claude and GPT models", "Other models"].map(usageGroupName), [
			"Gemini",
			"Claude & GPT",
			"Other",
		]);
	});

	it("fails with what agy said", () => {
		const failed = JSON.stringify({ status: "ERROR", response: "quota service down" });
		assert.throws(() => parseAgyUsage(failed), /^Error: quota service down$/);
		assert.throws(() => parseAgyUsage("nothing"), /gave no JSON/);
	});
});
