// Microsoft 365 on the page: its Settings part, and the approvals of an agent's mail and change.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { CodingRailRows } from "@earendil-works/pi-roam/v1/web/coding";
import { pluginRailRow } from "../../shared/plugin-rail-row.tsx";
import { ConnectionSettings } from "./connection-settings.tsx";
import { Microsoft365Kind, SendApproval, WriteApproval } from "./contract.ts";
import { messages } from "./messages.ts";
import { Microsoft365Symbol } from "./microsoft-365-symbol.tsx";
import { SendForm } from "./send-form.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, Microsoft365Kind, {
		title: messages.message("kindTitle"),
		icon: Microsoft365Symbol,
		views: [],
		configuration: true,
		settings: { component: ConnectionSettings, read: [] },
	});
	self.contribute(CodingRailRows, [pluginRailRow(Microsoft365Kind.name)]);
	requestForm(self, WriteApproval);
	requestForm(self, SendApproval, SendForm);
	self.contribute(Translations, messages.translations);
});
