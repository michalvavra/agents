import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { getClaudeCodeStatus, getClaudeCodeVersion } from "../claude-code/claude-code-cli.ts";
import { planName } from "../claude-code-catalog.server.ts";

test("reads the CLI's version, path, account and plan", async () => {
	const command = join(await mkdtemp(join(tmpdir(), "claude-account-")), "claude.mjs");
	const status = { loggedIn: true, email: "ann@example.com", subscriptionType: "max", planTier: "max_20x" };
	await writeFile(
		command,
		`#!/usr/bin/env node
console.log(process.argv[2] === "--version" ? "2.1.358 (Claude Code)" : ${JSON.stringify(JSON.stringify(status))});
`,
		{ mode: 0o755 },
	);
	const env = { ...process.env, PI_CLAUDE_CODE_COMMAND: command };
	const found = await getClaudeCodeStatus(env);
	assert.deepEqual([found.command, found.account, planName(found.planTier)], [command, "ann@example.com", "Max 20x"]);
	assert.equal(await getClaudeCodeVersion(command, env), "2.1.358");
	assert.equal(planName("pro"), "Pro");
	assert.equal(planName(undefined), undefined);
});
