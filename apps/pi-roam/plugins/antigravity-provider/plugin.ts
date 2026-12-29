// The maker of the plugin's names, in a module that imports nothing of the plugin's, so every file declaring a name
// imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names: each is `michalvavra.antigravity-provider.<short>`. */
export const antigravityProviderPlugin = plugin("michalvavra.antigravity-provider");
