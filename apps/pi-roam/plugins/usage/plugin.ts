// The maker of the plugin's names (`michalvavra.usage.<short>`). It imports nothing of the plugin's, so every file that
// declares a name imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names. */
export const usagePlugin = plugin("michalvavra.usage");
