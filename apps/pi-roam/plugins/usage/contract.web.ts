// Usage on the page, for other plugins' page code: a sheet over any page, a tab of a session
// (`useSessionSide()?.open(UsageTab)`), and the sidebar's link.

import { plugin } from "@earendil-works/pi-roam/v1/web";
import { usagePlugin } from "./plugin.ts";

/** The page's two sections, and its piece of the address. */
export type UsageSection = "subscriptions" | "sessions";

const usageWeb = plugin(usagePlugin.name);

/** The session tab's token. */
export const UsageTab = usageWeb.sidePart<UsageSection>("tab");

/** The sheet's id: `useModalRouteHref()(UsageSheet)` links to it. */
export const UsageSheet = usageWeb.modalRoute("sheet");

/** The id of the link in the sidebar's header. */
export const UsageLink = usagePlugin.id("link");
