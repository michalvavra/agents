// Provider stats on the page: a link below the sidebar's Search that opens it as a sheet, and the same page as a tab of
// a session.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { MonitoringIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { modalRouteView } from "@earendil-works/pi-roam/v1/web/kit";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { ProviderStatsKind } from "./contract.ts";
import { ProviderStatsSheet, ProviderStatsTab } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { providerStatsPlugin } from "./plugin.ts";
import { StatsPage } from "./stats-page.tsx";
import { statsRoute } from "./stats-route.ts";
import { SidebarLink, StatsSheet } from "./stats-sheet.tsx";

export default defineFacet((_host, self) => {
	const title = messages.message("title");
	// No view: the sidebar's tree lists every thing that has one, and this has its link at the top.
	thingPage(self, ProviderStatsKind, { title, icon: MonitoringIcon, views: [], configuration: true });
	// Search is 2.
	self.contribute(CodingRailSections, [
		{ slot: "header", part: providerStatsPlugin.id("link"), order: 3, component: SidebarLink },
	]);
	modalRouteView(self, { id: ProviderStatsSheet, component: StatsSheet, route: statsRoute });
	self.contribute(SessionParts, [
		sidePart({ token: ProviderStatsTab, title, icon: MonitoringIcon, component: StatsPage, route: statsRoute }),
	]);
	self.contribute(Translations, messages.translations);
});
