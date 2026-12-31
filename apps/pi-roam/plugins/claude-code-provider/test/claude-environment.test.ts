// The environment Claude Code gets: no API key, and no silent change of login or backend.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { discoverClaudeCatalog } from "../claude-cli.ts";
import {
	claudeCommandEnvironment,
	claudeEnvFlagOn,
	claudeTurnEnvironment,
	claudeWorkerEnvironment,
} from "../claude-environment.ts";
import { fakeTurn, testPool, userFrame } from "./claude-fixture.ts";

describe("Claude Code's environment", () => {
	it("refuses another login, address or backend for model discovery and requests", async (t) => {
		for (const name of [
			"ANTHROPIC_AUTH_TOKEN",
			"ANTHROPIC_BASE_URL",
			"ANTHROPIC_FOUNDRY_API_KEY",
			"CLAUDE_CODE_USE_BEDROCK",
			"CLAUDE_CODE_USE_VERTEX",
			"CLAUDE_CODE_USE_FOUNDRY",
		]) {
			const env = { [name]: "1", ANTHROPIC_API_KEY: "pi-test-dummy" };
			const refused = new RegExp(`refuses conflicting auth/backend overrides: ${name}$`, "u");
			await assert.rejects(discoverClaudeCatalog(env), refused);
			await assert.rejects(testPool(t).run(fakeTurn("unused", [userFrame("hi")], { env })), refused);
		}
	});

	it("takes a backend switched off for what it says", () => {
		assert.equal(claudeTurnEnvironment({ CLAUDE_CODE_USE_BEDROCK: "0" }, undefined).CLAUDE_CODE_USE_BEDROCK, "0");
		for (const off of [undefined, "", "0", "false", "No", " off "]) assert.equal(claudeEnvFlagOn(off), false);
		assert.equal(claudeEnvFlagOn("1"), true);
	});

	it("drops the API key without changing its source, and names the plugin's configuration folder", () => {
		const env = Object.freeze({ ANTHROPIC_API_KEY: "pi-test-dummy", PI_CLAUDE_CODE_CONFIG_DIR: "/config" });
		assert.deepEqual(claudeCommandEnvironment(env), {
			PI_CLAUDE_CODE_CONFIG_DIR: "/config",
			CLAUDE_CONFIG_DIR: "/config",
		});
	});

	it("caps the output of a turn that asks for it", () => {
		assert.equal(claudeTurnEnvironment({}, 1024).CLAUDE_CODE_MAX_OUTPUT_TOKENS, "1024");
	});

	it("hands a worker the installation's variables and nothing else", () => {
		const installation = {
			PI_CLAUDE_CODE_COMMAND: "claude",
			PI_CLAUDE_CODE_CONFIG_DIR: "/config",
			CLAUDE_CONFIG_DIR: "/other",
			PI_CLAUDE_CODE_POWERSHELL: "pwsh",
		};
		const env = { ...installation, ANTHROPIC_API_KEY: "pi-test-dummy", HOME: "/home/ann" };
		assert.deepEqual(claudeWorkerEnvironment(env), installation);
	});
});
