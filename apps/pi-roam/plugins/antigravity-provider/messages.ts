// The Antigravity provider's texts: its status line, its Settings and what a refused request says; and which of them say
// how the CLI stands.

import type { AntigravityCliStatus } from "./contract.ts";
import { antigravityProviderPlugin } from "./plugin.ts";

/** The plugin's texts, by key. */
export const messages = antigravityProviderPlugin.messages({
	en: {
		providerTitle: "Custom provider",
		checking: "Checking Antigravity…",
		signedIn: "Signed in through Antigravity CLI",
		signedOut: "Antigravity CLI needs a sign-in",
		statusMissing: "Antigravity CLI isn't installed",
		statusUnreadable: "Antigravity CLI's sign-in can't be read",
		cli: "Antigravity CLI",
		path: "Antigravity CLI path",
		account: "Antigravity account",
		plan: "Antigravity plan",
		installed: "Installed",
		notInstalled: "Not installed",
		loggedIn: "Logged in",
		loggedOut: "Logged out",
		loginUnknown: "Unknown",
		installInstructions: "Install the Antigravity CLI (`agy`), then choose Refresh models.",
		loginInstructions: "Run `agy login` in a terminal, then choose Refresh models.",
		signInAgain: "Antigravity manages its own login. Run `agy login` in a terminal, then choose Refresh models.",
		catalogFailed: "Antigravity's models can't be listed right now.",
	},
});

/** The message keys for one status; no `todo` when there is nothing to do, or nobody knows what. */
export type CliStatusTexts = {
	readonly line: "checking" | "signedIn" | "signedOut" | "statusMissing" | "statusUnreadable";
	/** Shown without an account's name. */
	readonly login: "loggedIn" | "loggedOut" | "loginUnknown";
	readonly todo?: "installInstructions" | "loginInstructions";
};

/** The texts for `status`. Only a failed check has a `detail`: without a login, it couldn't tell whether there is one. */
export function cliStatusTexts({ checking, available, loggedIn, detail }: AntigravityCliStatus): CliStatusTexts {
	if (checking) return { line: "checking", login: "loginUnknown" };
	if (loggedIn) return { line: "signedIn", login: "loggedIn" };
	if (!available) return { line: "statusMissing", login: "loggedOut", todo: "installInstructions" };
	if (detail !== undefined) return { line: "statusUnreadable", login: "loginUnknown" };
	return { line: "signedOut", login: "loggedOut", todo: "loginInstructions" };
}
