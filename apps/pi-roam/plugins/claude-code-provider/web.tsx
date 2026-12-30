// The Claude Code provider's page facet: a configuration kind with a status line and a Settings part, and no view.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage } from "@earendil-works/pi-roam/v1/web";
import { CodingRailRows } from "@earendil-works/pi-roam/v1/web/coding";
import { pluginRailRow } from "../../shared/plugin-rail-row.tsx";
import {
	CLAUDE_CODE_SETTINGS_READ,
	CLAUDE_CODE_STATUS_READ,
	ClaudeCodeProviderSettings,
	ClaudeCodeProviderStatus,
} from "./claude-code-provider-settings.tsx";
import { ClaudeSymbol } from "./claude-symbol.tsx";
import { ClaudeCodeProviderKind } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, ClaudeCodeProviderKind, {
		title: messages.message("providerTitle"),
		icon: ClaudeSymbol,
		views: [],
		configuration: true,
		settings: { component: ClaudeCodeProviderSettings, read: CLAUDE_CODE_SETTINGS_READ },
		status: { component: ClaudeCodeProviderStatus, read: CLAUDE_CODE_STATUS_READ },
	});
	self.contribute(CodingRailRows, [pluginRailRow(ClaudeCodeProviderKind.name)]);
	self.contribute(Translations, messages.translations);
});
