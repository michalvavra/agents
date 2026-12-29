// The sheet on a real server, its sections as their own members give them (no figures handed in): neither stays loading,
// and Sessions reads its files only once it shows.
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { ViewRoute } from "@earendil-works/pi-roam/v1/web";
import type { StatsSection } from "../contract.web.ts";
import { StatsSheet } from "../stats-sheet.tsx";

const at = (value: StatsSection) =>
	({ value, inner: [], go: () => {}, replace: () => {} }) as unknown as ViewRoute<StatsSection>;

it("says there are no subscriptions instead of loading for ever", async () => {
	const page = await componentPage({ as: "owner" });
	page.render(<StatsSheet close={() => {}} route={at("subscriptions")} />);
	await page.screen.findByText(/No subscriptions yet/);
});

it("reads the sessions once their tab shows", async () => {
	const page = await componentPage({ as: "owner" });
	page.render(<StatsSheet close={() => {}} route={at("sessions")} />);
	await page.screen.findByText(/No answers in this time range/);
	await page.loaded();
});
