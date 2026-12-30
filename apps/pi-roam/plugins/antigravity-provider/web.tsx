// The Antigravity provider's page facet: one configuration kind with CLI status and model Settings.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage } from "@earendil-works/pi-roam/v1/web";
import { CodingRailRows } from "@earendil-works/pi-roam/v1/web/coding";
import { pluginRailRow } from "../../shared/plugin-rail-row.tsx";
import {
	ANTIGRAVITY_SETTINGS_READ,
	ANTIGRAVITY_STATUS_READ,
	AntigravityProviderSettings,
	AntigravityProviderStatus,
} from "./antigravity-provider-settings.tsx";
import { AntigravitySymbol } from "./antigravity-symbol.tsx";
import { AntigravityProviderKind } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, AntigravityProviderKind, {
		title: messages.message("providerTitle"),
		icon: AntigravitySymbol,
		views: [],
		configuration: true,
		settings: { component: AntigravityProviderSettings, read: ANTIGRAVITY_SETTINGS_READ },
		status: { component: AntigravityProviderStatus, read: ANTIGRAVITY_STATUS_READ },
	});
	self.contribute(CodingRailRows, [pluginRailRow(AntigravityProviderKind.name)]);
	self.contribute(Translations, messages.translations);
});
