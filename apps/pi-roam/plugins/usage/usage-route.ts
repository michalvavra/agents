// The page's piece of the address: nothing (Subscriptions) or `sessions`.

import type { RouteShape } from "@earendil-works/pi-roam/v1/web";
import type { UsageSection } from "./contract.web.ts";

/** The page's sections in the address; any other segment is refused, as anything may be typed there. */
export const usageRoute: RouteShape<UsageSection> = {
	parse: (segments) => {
		if (segments.length === 0) return { value: "subscriptions", inner: [] };
		return segments.length === 1 && segments[0] === "sessions" ? { value: "sessions", inner: [] } : undefined;
	},
	format: (section) => (section === "sessions" ? ["sessions"] : []),
};
