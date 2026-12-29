// The Claude Code provider kind (`michalvavra.claude-code-provider.provider`): one seeded model provider in Global.
// Its login belongs to the official Claude Code CLI; Pi Roam stores no Claude credential.

import { bool, type IdOf, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { claudeCodeProviderPlugin } from "./plugin.ts";

/** The Claude Code CLI's installation and login, as the provider's Settings shows them. */
export const ClaudeCodeCliStatus = obj({
	/** The first check is still running: nothing else is known yet. */
	checking: bool(),
	available: bool(),
	loggedIn: bool(),
	subscription: bool(),
	version: opt(str()),
	path: opt(str()),
	account: opt(str()),
	plan: opt(str()),
	/** What went wrong, or what to do, in Claude Code's or the plugin's English. */
	detail: opt(str()),
	/** The status couldn't be read, so `loggedIn: false` doesn't mean logged out. */
	diagnostic: opt(bool()),
});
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

// `cliStatus` is plain, under no tick: everyone let in on the provider sees why its models can or can't be used, as
// they see the interface's own `info`. The kind's ticks are the interface's alone, and putting a plain member under one
// now would start a new history for things already made.
const ClaudeCodeProviderKindV2 = claudeCodeProviderPlugin.thing("provider", {
	implements: ModelProvider,
	version: 2,
	seed: { name: "Claude Code", input: {} },
	state: { cliStatus: ClaudeCodeCliStatusV2 },
	ticks: {},
	input: obj({}),
});

/** The seeded Claude Code model provider, version 3. */
export const ClaudeCodeProviderKind = ClaudeCodeProviderKindV2.evolve((e) => e.state("cliStatus", ClaudeCodeCliStatus));

/** The seeded Claude Code provider's id. */
export type ClaudeCodeProviderId = IdOf<typeof ClaudeCodeProviderKind>;
