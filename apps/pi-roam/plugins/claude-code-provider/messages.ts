// Texts for the Claude Code provider's status and Settings face.

import { claudeCodeProviderPlugin } from "./plugin.ts";

/** The plugin's texts, by key. */
export const messages = claudeCodeProviderPlugin.messages({
	en: {
		providerTitle: "Custom provider",
		checking: "Checking Claude Code…",
		signedIn: "Signed in through Claude Code CLI",
		signedOut: "Claude Code CLI needs a sign-in",
		cli: "Claude Code CLI",
		path: "Claude Code CLI path",
		account: "Claude Code account",
		plan: "Claude Code plan",
		installed: "Installed",
		notInstalled: "Not installed",
		loggedIn: "Logged in",
		loggedOut: "Logged out",
		loginInstructions: "Run `claude auth login` in a terminal, then choose Refresh models.",
		signInAgain:
			"Claude Code manages its own login. Run `claude auth login` in a terminal, then choose Refresh models.",
		catalogFailed: "Claude Code's models can't be listed right now.",
	},
});
