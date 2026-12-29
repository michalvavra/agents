// What a person should do about the CLI's status: install Claude Code, or log in. One rule for the Settings part and
// for a refused request, so neither sends someone without the CLI to `claude auth login`.

import type { ClaudeCodeCliStatus } from "./contract.ts";

/** The message key of what to do about `status`; `undefined` when nothing is, or `detail` says what went wrong. */
export function cliStatusHint(status: ClaudeCodeCliStatus): "installInstructions" | "loginInstructions" | undefined {
	if (status.checking || status.loggedIn || status.diagnostic === true) return undefined;
	return status.available ? "loginInstructions" : "installInstructions";
}
