// The sidebar's link and the ring it ends with. The link of a hold that failed is in `usage-page.test.tsx`.
// roam-test: server shared/page-server.ts

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochNow } from "@earendil-works/pi-roam/v1";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { DEFAULT_SIDEBAR_LIMIT, type UsageReport } from "../contract.ts";
import { UsageSheet } from "../contract.web.ts";
import { LimitLink, UsageSidebarLink } from "../sidebar-link.tsx";
import { usageLimit } from "../sources.ts";
import { PLAN } from "./held-usage.ts";

describe("the sidebar's link", () => {
	it("leads to the sheet, with no ring while no limit is reported", async () => {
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
});

describe("the ring", () => {
	const checkedAt = epochNow();
	const report = (id: string, name: string, usedPercent: number): UsageReport => ({
		id,
		title: name,
		...PLAN,
		windows: [usageLimit(name, 168, usedPercent)],
		checkedAt,
	});
	const show = (page: ComponentPage, reports: UsageReport[]) =>
		page.render(<LimitLink chosen={DEFAULT_SIDEBAR_LIMIT} manage={undefined} snapshot={{ reports, checkedAt }} />);

	it("names its limit once, in the link's name and on hover, with the number in it", async () => {
		const page = await componentPage({ as: "owner" });
		show(page, [report("claude-code", "Claude", 11), report("acme", "Acme", 97)]);
		const link = await page.screen.findByRole("link", { name: "Usage Claude, week: 11% used" });
		const ring = page.screen.getByRole("img", { name: "Claude, week: 11% used" });
		assert.deepEqual([ring.textContent, ring.dataset.alarm], ["11", "neutral"]);
		assert.equal(ring.querySelector("text")?.getAttribute("aria-hidden"), "true");
		await page.user.hover(link);
		await page.screen.findByText("Claude, week: 11% used");
	});

	it("alarms, and says whose limit it is when the chosen one isn't there", async () => {
		const page = await componentPage({ as: "owner" });
		show(page, [report("acme", "Acme", 82)]);
		const name = "Claude, week isn't reported. Most used limit instead: Acme, week: 82% used";
		const instead = await page.screen.findByRole("img", { name });
		assert.deepEqual([instead.textContent, instead.dataset.alarm], ["82", "warning"]);
		show(page, [report("claude-code", "Claude", 100)]);
		const full = await page.screen.findByRole("img", { name: "Claude, week: 100% used" });
		assert.deepEqual([full.textContent, full.dataset.alarm], ["100", "negative"]);
	});
});
