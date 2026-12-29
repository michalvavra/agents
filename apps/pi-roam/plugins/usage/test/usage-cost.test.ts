// What some use cost: paid apart from what a subscription covers, and what had no price.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { messages } from "../messages.ts";
import { usageCost } from "../usage-cost.ts";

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
