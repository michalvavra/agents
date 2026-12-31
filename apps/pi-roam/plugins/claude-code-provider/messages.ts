// The texts of the Claude Code provider's status line, Settings part and refusals, and which one says what a person
// should do about the CLI's status: install Claude Code, or log in. That is one rule for the Settings part and for a
// refused request, so neither sends someone without the CLI to `claude auth login`.

import type { ClaudeCodeCliStatus } from "./contract.ts";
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

/** The message key of what to do about `status`; `undefined` when nothing is, or `detail` says what went wrong. */
export function cliStatusHint(status: ClaudeCodeCliStatus): "installInstructions" | "loginInstructions" | undefined {
	if (status.checking || status.loggedIn || status.diagnostic === true) return undefined;
	return status.available ? "loginInstructions" : "installInstructions";
}
