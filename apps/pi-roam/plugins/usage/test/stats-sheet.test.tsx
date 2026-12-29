// The sheet on a phone and the sidebar's link, on a real Pi with the seeded thing.
import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { ViewRoute } from "@earendil-works/pi-roam/v1/web";
import { ProviderStatsSheet, type StatsSection } from "../contract.web.ts";
import { SidebarLink, StatsSheet } from "../stats-sheet.tsx";

it("links to the sheet from the sidebar", async () => {
	const page = await componentPage({ as: "owner" });
	page.render(<SidebarLink />);
	const link = await page.screen.findByRole("link", { name: /Provider stats/ });
	assert.ok(link.getAttribute("href")?.includes(`modal=${ProviderStatsSheet}`));
});

it("shows both sections in the sheet and closes", async () => {
	const page = await componentPage({ as: "owner", viewport: { width: 390, height: 844, phone: true } });
	let closed = 0;
	const moved: string[] = [];
	const move = (section: StatsSection) => void moved.push(section);
	const route = { value: "subscriptions", inner: [], go: move, replace: move } as unknown as ViewRoute<StatsSection>;
	page.render(<StatsSheet close={() => closed++} route={route} />);
	await page.user.click(await page.screen.findByRole("tab", { name: "Sessions" }));
	assert.deepEqual(moved, ["sessions"]);
	await page.user.click(page.screen.getByRole("button", { name: "Close" }));
	assert.equal(closed, 1);
});
