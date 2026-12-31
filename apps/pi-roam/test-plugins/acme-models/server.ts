// The subscriptions and models of the model preferences' page tests: a plan, one plan with two limit groups, and
// models paid for by use. Nothing here asks a real account.
// roam-test: keeps no state
// roam-test: keeps no state

import { constant, defineFacet, type EpochMs, invalid, plugin } from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelId,
	type ModelInfo,
	type ModelProviderInfo,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelRows, modelRows } from "@earendil-works/pi-roam/v1/server/providers";
import type { SubscriptionSource, SubscriptionSources, UsageWindow } from "../../plugins/usage/sources.ts";
import { AcmeModelProvider, AcmePlanProvider, acmePlugin } from "./contract.ts";

const model = (id: string, name: string, input: number, output: number): ModelInfo => ({
	// The brand is made here: these models are the test's own.
	model: id as ModelId,
	name,
	reasoning: false,
	thinkingLevels: ["off"],
	contextWindow: 100_000,
	cost: { input, output, cacheRead: 0, cacheWrite: 0 },
});
const MODELS = [
	model("claude-opus-5-5", "Claude Opus 5.5", 4, 20),
	model("deepseek-v4", "DeepSeek V4", 0.15, 0.6),
	model("deepseek-v4-mini", "DeepSeek V4 Mini", 0.0525, 0.2),
	model("kimi-k3", "Kimi K3", 3, 15),
];
const INFO: ModelProviderInfo = {
	providerType: "acme-cloud" as ProviderTypeId,
	providerName: "Acme Cloud",
	method: "api_key",
	status: "signedIn",
	catalog: { kind: "listed" },
};
/** Signed out, as Claude Code's and Antigravity's providers are: with no models. */
const SIGNED_OUT: ModelProviderInfo = {
	...INFO,
	providerType: "acme-plan" as ProviderTypeId,
	providerName: "Acme Plan",
	status: "signInAgain",
};
const refuse = async (): Promise<never> => {
	throw invalid("args", "acme.models: a test's provider makes no requests");
};
const AcmeRows = acmePlugin.local("model-rows", {
	version: 1,
	params: {},
	members: { rows: ModelRows, none: ModelRows },
});
/** Usage's registry by its name: a test server loads this folder alone, which can't import from another's. */
const Sources: typeof SubscriptionSources = plugin("michalvavra.usage").registry<
	readonly SubscriptionSource[],
	readonly SubscriptionSource[]
>("sources", { version: 1 });

/** A week's limit used up to `usedPercent`, which resets in `hours`. */
const week = (name: string, usedPercent: number, hours: number, group?: string): UsageWindow => ({
	id: `${name}:7d`,
	name,
	period: "7d",
	usedPercent,
	// The brand is made here: milliseconds since the epoch.
	resetsAt: (Date.now() + hours * 3_600_000) as EpochMs,
	windowMs: 7 * 24 * 3_600_000,
	...(group === undefined ? {} : { group }),
});

export default defineFacet((host, self) => {
	host.serve(AcmeRows, (_params, object) => ({
		rows: modelRows(object, constant(MODELS)),
		none: modelRows(object, constant([])),
	}));
	thingServer(host, AcmeModelProvider, {
		implement: ({ self: object }) => ({
			info: constant(INFO),
			models: object.list("models", object.get(AcmeRows, {}).rows).value,
			modelsRefreshedAt: constant({ kind: "none" } as const),
			promptCache: constant(DEFAULT_PROMPT_CACHE),
			authorize: refuse,
			signInAgain: refuse,
			refreshModels: refuse,
			setPromptCache: refuse,
		}),
	});
	thingServer(host, AcmePlanProvider, {
		implement: ({ self: object }) => ({
			info: constant(SIGNED_OUT),
			models: object.list("models", object.get(AcmeRows, {}).none).value,
			modelsRefreshedAt: constant({ kind: "none" } as const),
			promptCache: constant(DEFAULT_PROMPT_CACHE),
			authorize: refuse,
			signInAgain: refuse,
			refreshModels: refuse,
			setPromptCache: refuse,
		}),
	});
	self.contribute(Sources, [
		{
			id: "acme-plan",
			title: "Acme Plan",
			billing: "subscription",
			providerKind: AcmePlanProvider.name,
			read: async () => ({
				plan: "Max",
				windows: [week("Acme", 29, 76)],
			}),
		},
		{
			id: "duo",
			title: "Duo",
			billing: "subscription",
			limitGroups: [
				{ key: "left", label: "Left", modelPrefixes: ["left"] },
				{ key: "right", label: "Right", modelPrefixes: ["right"] },
			],
			read: async () => ({
				plan: "Pro",
				windows: [week("Left", 91, 30, "left"), week("Right", 100, 50, "right")],
			}),
		},
		{
			id: "acme-cloud",
			title: "Acme Cloud",
			billing: "usage",
			providerKind: AcmeModelProvider.name,
			read: async () => ({ credit: { remaining: 28.45, currency: "USD" }, windows: [] }),
		},
	]);
});
