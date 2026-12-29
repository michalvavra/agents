// Provider stats on the page: a sheet over any page, and a tab of a session (`useSessionSide()?.open(ProviderStatsTab)`).

import { plugin } from "@earendil-works/pi-roam/v1/web";
import { providerStatsPlugin } from "./plugin.ts";

/** The page's two sections, and its piece of the address. */
export type StatsSection = "subscriptions" | "sessions";

const web = plugin(providerStatsPlugin.name);

/** The tab's token. */
export const ProviderStatsTab = web.sidePart<StatsSection>("tab");

/** The sheet's id: `useModalRouteHref()(ProviderStatsSheet)` links to it. */
export const ProviderStatsSheet = web.modalRoute("sheet");
