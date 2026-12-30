// The seeded model providers for the tests of the model preferences: one whose models are of several families, with
// prices, and a signed out one, which lists none.

import { obj, plugin } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";

export const acmePlugin = plugin("acme.models");

export const AcmeModelProvider = acmePlugin.thing("provider", {
	implements: ModelProvider,
	version: 1,
	seed: { name: "Acme Cloud", input: {} },
	ticks: {},
	input: obj({}),
});

export const AcmePlanProvider = acmePlugin.thing("plan-provider", {
	implements: ModelProvider,
	version: 1,
	seed: { name: "Acme Plan", input: {} },
	ticks: {},
	input: obj({}),
});
