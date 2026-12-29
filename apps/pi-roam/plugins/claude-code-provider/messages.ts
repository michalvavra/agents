// The texts of the Claude Code provider's status line, Settings part and refusals.

import { claudeCodeProviderPlugin } from "./plugin.ts";

/** The plugin's texts, by key. */
export const messages = claudeCodeProviderPlugin.messages({
	en: {
		providerTitle: "Custom provider",
		checking: "Checking Claude Code…",
		signedIn: "Signed in through Claude Code CLI",
		signedOut: "Claude Code CLI needs a sign-in",
		statusMissing: "Claude Code CLI isn't installed",
		statusUnreadable: "Claude Code CLI's sign-in can't be read",
		cli: "Claude Code CLI",
		path: "Claude Code CLI path",
		account: "Claude Code account",
		plan: "Claude Code plan",
		installed: "Installed",
		notInstalled: "Not installed",
		loggedIn: "Logged in",
		loggedOut: "Logged out",
		loginUnknown: "Unknown",
		installInstructions:
			"Run `npm install -g @anthropic-ai/claude-code` in a terminal, or set PI_CLAUDE_CODE_COMMAND to the executable, then choose Refresh models.",
		loginInstructions: "Run `claude auth login` in a terminal, then choose Refresh models.",
		signInAgain:
			"Claude Code manages its own login. Run `claude auth login` in a terminal, then choose Refresh models.",
		catalogFailed: "Claude Code's models can't be listed right now.",
		refreshFailed: "Claude Code's models couldn't be refreshed.",
	},
});
