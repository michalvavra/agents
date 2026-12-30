// The test's model providers on a session's worker: a session holds only things of kinds its worker knows.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { AcmeModelProvider, AcmePlanProvider } from "./contract.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, AcmeModelProvider);
	thingHarness(self, AcmePlanProvider);
});
