// The Antigravity provider kind (`michalvavra.antigravity-provider.provider`): one seeded model provider in Global.
// Its login belongs to the official Antigravity CLI; Pi Roam stores no Google credential.

import { bool, type IdOf, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { antigravityProviderPlugin } from "./plugin.ts";

/** The official Antigravity CLI's installation and login state, as the provider's Settings shows it. */
export const AntigravityCliStatus = obj({
	checking: bool(),
	available: bool(),
	loggedIn: bool(),
	version: opt(str()),
	path: opt(str()),
	account: opt(str()),
	plan: opt(str()),
	detail: opt(str()),
});

/** The official Antigravity CLI's installation and login state. */
export type AntigravityCliStatus = Static<typeof AntigravityCliStatus>;

/** The CLI status as kind version 1 declared it; version 2 adds the path, account and plan. */
const AntigravityCliStatusV1 = obj({
	checking: bool(),
	available: bool(),
	loggedIn: bool(),
	version: opt(str()),
	detail: opt(str()),
});

const AntigravityProviderKindV1 = antigravityProviderPlugin.thing("provider", {
	implements: ModelProvider,
	version: 1,
	seed: { name: "Antigravity", input: {} },
	state: { cliStatus: AntigravityCliStatusV1 },
	ticks: {},
	input: obj({}),
});

/** The seeded Antigravity model provider; its `authorize` delegates authentication to the Antigravity CLI. */
export const AntigravityProviderKind = AntigravityProviderKindV1.evolve((e) =>
	e.state("cliStatus", AntigravityCliStatus),
);

/** The seeded Antigravity provider thing's id. */
export type AntigravityProviderId = IdOf<typeof AntigravityProviderKind>;
