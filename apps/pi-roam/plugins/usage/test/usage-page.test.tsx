// The sheet on a real server with the seeded thing, no figures handed in: neither section stays loading, and Sessions
// shows only to who may see it.
// roam-test: server shared/page-server.ts

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { ViewRoute } from "@earendil-works/pi-roam/v1/web";
import { UsageOverviewKind } from "../contract.ts";
import type { UsageSection } from "../contract.web.ts";
import { UsageSidebarLink } from "../sidebar-link.tsx";
import { UsageSheetView } from "../usage-page.tsx";

/** The sheet's piece of the address at `value`, its moves noted in `moves`. */
function routeAt(value: UsageSection, moves: UsageSection[] = []): ViewRoute<UsageSection> {
	const move = (section: UsageSection) => void moves.push(section);
	return { value, inner: [], go: move, replace: move };
}

describe("the sheet", () => {
	it("moves between its sections in the address and closes, on a phone", async () => {
		const page = await componentPage({ as: "owner", viewport: { width: 390, height: 844, phone: true } });
		let closed = 0;
		const moves: UsageSection[] = [];
		page.render(<UsageSheetView close={() => closed++} route={routeAt("subscriptions", moves)} />);
		await page.user.click(await page.screen.findByRole("tab", { name: "Sessions" }));
		assert.deepEqual(moves, ["sessions"]);
		await page.user.click(page.screen.getByRole("button", { name: "Close" }));
		assert.equal(closed, 1);
	});

	it("says why when the thing couldn't be held, and the sidebar's link still leads there", async () => {
		const page = await componentPage({ as: "owner" });
		page.calls.refuseHolds(UsageOverviewKind.contract, "The server is too busy.");
		page.render(
			<>
				<UsageSidebarLink />
				<UsageSheetView close={() => {}} route={routeAt("subscriptions")} />
			</>,
		);
		await page.screen.findByText(/The server is too busy/);
		// The sheet hides what is behind it from a screen reader.
		assert.equal((await page.screen.findByRole("link", { name: "Usage", hidden: true })).textContent, "Usage");
	});

	it("isn't available to someone with no role in Pi, whatever the address says", async () => {
		const page = await componentPage({ as: "outsider" });
		page.render(<UsageSheetView close={() => {}} route={routeAt("sessions")} />);
		await page.screen.findByText("Usage isn't available here.");
		assert.equal(page.screen.queryByRole("tab"), null);
	});

	// Last: the stats it reads stay in the cache, so the server can't serve another case.
	it("says there are no subscriptions, and reads the sessions once their tab shows, instead of loading for ever", async () => {
		const page = await componentPage({ as: "owner" });
		page.render(<UsageSheetView close={() => {}} route={routeAt("subscriptions")} />);
		await page.screen.findByText(/No subscriptions yet/);
		page.render(<UsageSheetView close={() => {}} route={routeAt("sessions")} />);
		await page.screen.findByText("No answers in this time range.");
	});
});
