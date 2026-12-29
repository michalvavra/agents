// The maker of the plugin's names, each `<name>.<short>`. It imports nothing of the plugin's, so every file declaring a
// name imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

/** Makes every name the plugin declares. */
export const claudeCodeProviderPlugin = plugin("michalvavra.claude-code-provider");
