// Which texts say how the CLI stands: its status line, whose login it has, and what a person can do about it.

import type { AntigravityCliStatus } from "./contract.ts";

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
