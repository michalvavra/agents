// Usage on a session's worker: the agents' two tools on the Usage thing.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { UsageOverviewKind } from "./contract.ts";
import { usagePlugin } from "./plugin.ts";
import { usageAgentTools } from "./usage-agent-tools.ts";

export default defineFacet((host) => {
	// A registry is read from an object's `self` (a facet's setup only contributes), so the tools come from a
	// host-lifetime object of their own.
	contribute(host, usagePlugin.id("agent-tools"), (self) => {
		const { session } = self.registry(WorkerRuntime).value;
		thingTools(self, UsageOverviewKind, usageAgentTools(session));
	});
});
