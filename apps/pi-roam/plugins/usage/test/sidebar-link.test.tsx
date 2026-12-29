// The sidebar's link in each state of its hold, and the limit it ends with.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochNow } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { UsageOverviewKind } from "../contract.ts";
import { UsageSheet } from "../contract.web.ts";
import { HighestLimit, UsageSidebarLink } from "../sidebar-link.tsx";
import { usageLimit } from "../sources.ts";
import { heldUsage } from "./held-usage.ts";

describe("the sidebar's link", () => {
	it("leads to the sheet, with no limit while none is reported", async () => {
		const page = await componentPage({ as: "owner" });
		page.render(<UsageSidebarLink />);
		const link = await page.screen.findByRole("link", { name: "Usage" });
		const { searchParams } = new URL(link.getAttribute("href") ?? "", location.href);
		assert.equal(searchParams.get("modal"), UsageSheet);
		await page.loaded();
		assert.equal(link.textContent, "Usage");
	});

	it("isn't there for someone with no role in Pi", async () => {
		const page = await componentPage({ as: "outsider" });
		page.render(<UsageSidebarLink />);
		await page.loaded();
		assert.equal(page.screen.queryByRole("link"), null);
	});

	it("still leads to the sheet, which says why, when the thing couldn't be held", async () => {
		const page = await componentPage({ as: "owner" });
		page.calls.refuseHolds(UsageOverviewKind.contract, "not now");
		page.render(<UsageSidebarLink />);
		assert.equal((await page.screen.findByRole("link", { name: "Usage" })).textContent, "Usage");
	});
});

describe("the highest limit", () => {
	const report = { id: "acme", title: "Acme", checkedAt: epochNow() };

	it("is the most used one of all subscriptions, with its alarm", async () => {
		const page = await componentPage({ as: "owner" });
		const reports = [
			{ ...report, windows: [usageLimit("Acme", 5, 12), usageLimit("Acme", 168, 95.6)] },
			{ ...report, id: "other", windows: [usageLimit("Other", 5, 40)] },
		];
		page.render(<HighestLimit held={heldUsage(reports)} />);
		const limit = await page.screen.findByTitle("Highest limit: 96% used");
		assert.deepEqual([limit.textContent, limit.dataset.alarm], ["96%", "negative"]);
	});

	it("is nothing when no subscription reports one", async () => {
		const page = await componentPage({ as: "owner" });
		page.render(
			<p>
				Limit: <HighestLimit held={heldUsage([{ ...report, windows: [] }])} />
			</p>,
		);
		assert.equal((await page.screen.findByText(/^Limit:/)).textContent?.trim(), "Limit:");
	});
});
