// The Antigravity provider's texts: its status line, its Settings and what a refused request says.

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
