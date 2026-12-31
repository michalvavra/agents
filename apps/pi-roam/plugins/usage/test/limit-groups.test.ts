// Resets a person may use by hand: when they are there, and what agents get to know of them. Pure.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { UsageReport } from "../contract.ts";
import { canResetLimit, usableLimitResets } from "../limit-groups.ts";
import { figuresOfV1, plainSnapshot, snapshotOfV2 } from "../plain-snapshot.ts";
import { usageLimit } from "../sources.ts";
import { PLAN } from "./held-usage.ts";

const NOW = Date.UTC(2026, 11, 30) as EpochMs;
const LATER = (NOW + 1000) as EpochMs;

describe("limit resets", () => {
	it("are there only while some are left and the soonest hasn't expired", () => {
		assert.equal(usableLimitResets({}, NOW), undefined, "not reported");
		assert.equal(usableLimitResets({ limitResets: { available: 0 } }, NOW), undefined);
		assert.deepEqual(usableLimitResets({ limitResets: { available: 1 } }, NOW), { available: 1 });
		const two = { available: 2, expiresAt: LATER };
		assert.deepEqual(usableLimitResets({ limitResets: two }, NOW), two);
		assert.equal(usableLimitResets({ limitResets: two }, LATER), undefined, "nobody knows how many are left");
	});

	it("bring back the limits they are for, or any where they don't say", () => {
		assert.ok(canResetLimit({ available: 1 }, { period: "7d" }));
		assert.ok(canResetLimit({ available: 1, periods: ["7d"] }, { period: "7d" }));
		assert.ok(!canResetLimit({ available: 1, periods: ["5h"] }, { period: "7d" }));
	});
});

describe("the figures agents get", () => {
	const report: UsageReport = {
		id: "acme",
		title: "Acme",
		...PLAN,
		windows: [{ ...usageLimit("Acme", 5, 40), group: "default" }],
		limitResets: { available: 1, expiresAt: LATER },
		checkedAt: NOW,
	};
	const bare = { id: "acme", title: "Acme", windows: [usageLimit("Acme", 5, 40)], checkedAt: NOW };
	const snapshot = { reports: [report], checkedAt: NOW };

	it("have the resets while they are there, and no word of them otherwise", () => {
		assert.deepEqual(plainSnapshot(snapshot, NOW).reports, [{ ...bare, limitResets: report.limitResets }]);
		assert.deepEqual(plainSnapshot(snapshot, LATER).reports, [bare]);
		const { limitResets: _resets, ...unsaid } = report;
		assert.deepEqual(plainSnapshot({ ...snapshot, reports: [unsaid] }, NOW).reports, [bare]);
	});

	it("have none for holders of the kind's earlier versions, which don't know them", () => {
		assert.deepEqual(figuresOfV1(plainSnapshot(snapshot, NOW)).reports, [bare]);
		const { limitResets: _resets, ...rest } = report;
		assert.deepEqual(snapshotOfV2(snapshot).reports, [rest]);
	});
});
