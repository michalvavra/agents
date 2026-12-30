// Usage on the page: a link below the sidebar's Search that opens it as a sheet, and the same page as a session's tab.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { MonitoringIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { CodingRailRows, CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { modalRouteView } from "@earendil-works/pi-roam/v1/web/kit";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { pluginRailRow } from "../../shared/plugin-rail-row.tsx";
import { UsageOverviewKind } from "./contract.ts";
import { UsageLink, UsageSheet, UsageTab } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { UsageSidebarLink } from "./sidebar-link.tsx";
import { UsagePageView } from "./usage-page.tsx";
import { usageRoute } from "./usage-route.ts";
import { SETTINGS_READ, UsageSettings } from "./usage-settings.tsx";
import { UsageSheetView } from "./usage-sheet.tsx";

export default defineFacet((_host, self) => {
	const title = messages.message("title");
	// No view: the sidebar's tree lists every thing that has one, and this has its link at the top.
	thingPage(self, UsageOverviewKind, {
		title,
		icon: MonitoringIcon,
		views: [],
		configuration: true,
		settings: { component: UsageSettings, read: SETTINGS_READ },
	});
	self.contribute(CodingRailRows, [pluginRailRow(UsageOverviewKind.name)]);
	// Search is 2.
	self.contribute(CodingRailSections, [{ slot: "header", part: UsageLink, order: 3, component: UsageSidebarLink }]);
	modalRouteView(self, { id: UsageSheet, component: UsageSheetView, route: usageRoute });
	self.contribute(SessionParts, [
		sidePart({ token: UsageTab, title, icon: MonitoringIcon, component: UsagePageView, route: usageRoute }),
	]);
	self.contribute(Translations, messages.translations);
});
