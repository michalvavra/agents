// The maker of the plugin's names, in a module that imports nothing of the plugin's, so contracts import it without a
// cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names. */
export const providerStatsPlugin = plugin("michalvavra.provider-stats");
