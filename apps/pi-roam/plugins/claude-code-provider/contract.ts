// The Claude Code provider kind (`michalvavra.claude-code-provider.provider`): one seeded model provider in Global.
// Its login belongs to the official Claude Code CLI; Pi Roam stores no Claude credential.

import { bool, type IdOf, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { claudeCodeProviderPlugin } from "./plugin.ts";

/** The official Claude Code CLI's installation and login state, as the provider's Settings shows it. */
export const ClaudeCodeCliStatus = obj({
	checking: bool(),
	available: bool(),
	loggedIn: bool(),
	subscription: bool(),
	version: opt(str()),
	path: opt(str()),
	account: opt(str()),
	plan: opt(str()),
	detail: opt(str()),
	diagnostic: opt(bool()),
});

/** The official Claude Code CLI's installation and login state. */
export type ClaudeCodeCliStatus = Static<typeof ClaudeCodeCliStatus>;

/** The CLI status as kind version 2 declared it; version 3 adds the version, path and account. */
const ClaudeCodeCliStatusV2 = obj({
	checking: bool(),
	available: bool(),
	loggedIn: bool(),
	subscription: bool(),
	plan: opt(str()),
	detail: opt(str()),
	diagnostic: opt(bool()),
});

const ClaudeCodeProviderKindV2 = claudeCodeProviderPlugin.thing("provider", {
	implements: ModelProvider,
	version: 2,
	seed: { name: "Claude Code", input: {} },
	state: { cliStatus: ClaudeCodeCliStatusV2 },
	ticks: {},
	input: obj({}),
});

/** The seeded Claude Code model provider; its `authorize` delegates authentication to the Claude Code CLI. */
export const ClaudeCodeProviderKind = ClaudeCodeProviderKindV2.evolve((e) => e.state("cliStatus", ClaudeCodeCliStatus));

/** The seeded Claude Code provider thing's id. */
export type ClaudeCodeProviderId = IdOf<typeof ClaudeCodeProviderKind>;
