// What Settings and a refused request tell a person to do, by the CLI's status. Pure.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cliStatusHint } from "../cli-status-hint.ts";
import type { ClaudeCodeCliStatus } from "../contract.ts";

const status = (change: Partial<ClaudeCodeCliStatus>): ClaudeCodeCliStatus => ({
	checking: false,
	available: true,
	loggedIn: false,
	subscription: false,
	...change,
});

describe("the CLI status hint", () => {
	for (const [rule, given, hint] of [
		["says how to install a missing CLI, not to log in", status({ available: false }), "installInstructions"],
		["says how to log in to an installed CLI", status({}), "loginInstructions"],
		["says nothing during the first check", status({ checking: true, available: false }), undefined],
		["says nothing once logged in", status({ loggedIn: true }), undefined],
		["leaves an unreadable status to its detail", status({ diagnostic: true, detail: "boom" }), undefined],
	] as const) {
		it(rule, () => assert.equal(cliStatusHint(given), hint));
	}
});
