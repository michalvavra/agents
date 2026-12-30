// What a check of the CLI finds, against the fake one: its login and version, and a failure told apart from a logout.

import assert from "node:assert/strict";
import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { type ClaudeCliCheck, checkClaudeCli, claudePlanName, readClaudeVersion } from "../claude-cli.ts";
import { fakeClaudeCommand, LEAKED_SECRET, testFolder } from "./claude-fixture.ts";

describe("the Claude Code CLI's check", () => {
	it("reads the CLI's path, account, plan and version, without an inherited API key", async (t) => {
		const command = await fakeClaudeCommand(await testFolder(t));
		const status = { loggedIn: true, email: "ann@example.com", subscriptionType: "max", planTier: "max_20x" };
		const env = {
			...process.env,
			PI_CLAUDE_CODE_COMMAND: command,
			ANTHROPIC_API_KEY: "pi-test-dummy",
			FAKE_STATUS: `a launcher's own words\n${JSON.stringify(status)}`,
		};
		const check = await checkClaudeCli(env);
		assert.deepEqual(check, {
			kind: "signedIn",
			command,
			account: "ann@example.com",
			plan: "max",
			planTier: "max_20x",
		});
		assert.equal(claudePlanName(check), "Max 20x");
		assert.equal(await readClaudeVersion(command, env), "2.1.358");
	});

	it("names a plan without its size, and none for a login billed by use", () => {
		const signedIn: ClaudeCliCheck = { kind: "signedIn", command: "claude" };
		assert.equal(claudePlanName({ ...signedIn, plan: "pro" }), "Pro");
		assert.equal(claudePlanName(signedIn), undefined);
	});

	it("tells a logout, a failure and other output apart", async (t) => {
		const command = await fakeClaudeCommand(await testFolder(t));
		const checkWith = (env: Record<string, string>) =>
			checkClaudeCli({ ...process.env, PI_CLAUDE_CODE_COMMAND: command, ...env });
		assert.deepEqual(await checkWith({ FAKE_STATUS: '{"loggedIn":false}' }), { kind: "signedOut", command });
		const failure = "Claude Code status check failed";
		assert.deepEqual(await checkWith({ FAKE_STATUS_ERROR: "boom" }), {
			kind: "unreadable",
			command,
			detail: `${failure} (exit 3): unexpected auth status output: boom`,
		});
		assert.deepEqual(await checkWith({ FAKE_STATUS: "not-json-at-all" }), {
			kind: "unreadable",
			command,
			detail: `${failure} (exit 0): unexpected auth status output: not-json-at-all`,
		});
	});

	it("quotes no secret the CLI printed, also where the quote is cut", async (t) => {
		const command = await fakeClaudeCommand(await testFolder(t));
		const checkWith = (env: Record<string, string>) =>
			checkClaudeCli({ ...process.env, PI_CLAUDE_CODE_COMMAND: command, ...env });
		const filler = "x ".repeat(230);
		for (const name of ["FAKE_STATUS", "FAKE_STATUS_ERROR"]) {
			const check = await checkWith({ [name]: `login ${LEAKED_SECRET} ${filler}` });
			assert.equal(check.kind, "unreadable");
			const detail = check.kind === "unreadable" ? check.detail : "";
			assert.doesNotMatch(detail, /s3cr3t/u, name);
			assert.match(detail, /login <redacted> x x/u, name);
		}
	});

	it("says a command that can't start is unreadable, and one that isn't there missing", async (t) => {
		const folder = await testFolder(t);
		assert.deepEqual(await checkClaudeCli({ PI_CLAUDE_CODE_COMMAND: join(folder, "nowhere") }), { kind: "missing" });
		assert.deepEqual(await checkClaudeCli({ PATH: folder }), { kind: "missing" });
		if (process.platform === "win32") return;
		const broken = join(folder, "broken");
		await writeFile(broken, "#!/nowhere/interpreter\n");
		await chmod(broken, 0o755);
		const check = await checkClaudeCli({ PATH: folder, PI_CLAUDE_CODE_COMMAND: "broken" });
		assert.equal(check.kind === "unreadable" && check.command, broken);
	});

	it("rejects with the reason of the signal that ends it", async (t) => {
		const command = await fakeClaudeCommand(await testFolder(t));
		const reason = new Error("no longer wanted");
		const check = checkClaudeCli({ ...process.env, PI_CLAUDE_CODE_COMMAND: command }, AbortSignal.abort(reason));
		await assert.rejects(check, reason);
	});
});
