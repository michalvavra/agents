// Usage on a session's worker: the agents' tools on the Usage thing.

import { contribute, defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { againWhen, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { UsageOverviewKind } from "./contract.ts";
import { usagePlugin } from "./plugin.ts";
import {
	availableModelsTool,
	type HeldModelProvider,
	PREFERENCES_DESCRIPTION,
	refreshTool,
	USAGE_DESCRIPTION,
	usageTool,
} from "./usage-agent-tools.ts";

export default defineFacet((host) => {
	// A registry is read from an object's `self` (a facet's setup only contributes), so the tools come from a
	// host-lifetime object of their own.
	contribute(host, usagePlugin.id("agent-tools"), (self) => {
		const { session } = self.registry(WorkerRuntime).value;
		let providers: readonly HeldModelProvider[] = [];
		// Gives the agents nothing: it is how a plugin gets to know the model providers they hold.
		thingHarness(self, ModelProvider, (things) => {
			providers = things.filter(({ granted }) => granted.has("use"));
			return {};
		});
		// The same objects at each call of the part, so that only a flip of the switch installs anything again.
		const always = [usageTool(session), refreshTool(session)];
		const withPreferences = [...always, availableModelsTool(session, () => providers)];
		// Not `thingTools`: its tools and its description stand whatever the thing says.
		thingHarness(self, UsageOverviewKind, (things) => {
			const nearest = things.at(-1);
			const read = nearest && withTicks(nearest.ref, "read");
			if (read === undefined) return {};
			const { enabled } = read.modelPreferences.value;
			return {
				description: enabled ? PREFERENCES_DESCRIPTION : USAGE_DESCRIPTION,
				tools: enabled ? withPreferences : always,
				again: againWhen([read.modelPreferences], (preferences) => preferences.enabled),
			};
		});
	});
});
