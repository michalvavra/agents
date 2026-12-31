// What the CLI is asked, against the fake one: its login and version, with a failure told apart from a logout, and its
// model catalog: the rows it answers, the person's privacy choices kept, and its failures. Real processes, since the
// environment they get is the point.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import {
	type ClaudeCliCheck,
	checkClaudeCli,
	claudePlanName,
	discoverClaudeCatalog,
	readClaudeVersion,
} from "../claude-cli.ts";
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

const PRIVACY_FLAGS = [
	"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
	"DISABLE_TELEMETRY",
	"DO_NOT_TRACK",
	"DISABLE_GROWTHBOOK",
] as const;

const SAFETY_FLAGS = [
	"DISABLE_AUTOUPDATER",
	"DISABLE_FEEDBACK_COMMAND",
	"CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL",
	"DISABLE_ERROR_REPORTING",
] as const;

const PUBLIC_MODELS = ["default", "sonnet", "opus"];

/** Asks the fake CLI with `env` over an environment without privacy flags; the models and the environment it got. */
async function discover(t: TestContext, env: Record<string, string> = {}) {
	const folder = await testFolder(t);
	const log = join(folder, "environment.json");
	const rows = await discoverClaudeCatalog({
		...Object.fromEntries(PRIVACY_FLAGS.map((name) => [name, undefined])),
		PI_CLAUDE_CODE_COMMAND: await fakeClaudeCommand(folder),
		FAKE_ENV_LOG: log,
		...env,
	});
	const got = JSON.parse(await readFile(log, "utf8")) as Record<string, string>;
	for (const name of SAFETY_FLAGS) assert.equal(got[name], "1", name);
	return { values: rows.map(({ value }) => value), got };
}

describe("model discovery", () => {
	it("lists models beyond the public ones without enabling updates or uploads, dropping malformed rows", async (t) => {
		const { values, got } = await discover(t);
		assert.deepEqual(values, [...PUBLIC_MODELS, "claude-mythos-5-1"]);
		for (const name of PRIVACY_FLAGS) assert.equal(got[name], undefined, name);
	});

	it("honors each inherited privacy flag", async (t) => {
		await Promise.all(
			PRIVACY_FLAGS.map(async (name) => {
				const { values, got } = await discover(t, { [name]: "1" });
				assert.deepEqual(values, PUBLIC_MODELS, name);
				assert.equal(got[name], "1");
			}),
		);
	});

	it("keeps privacy values as they are, zero included", async (t) => {
		assert.equal((await discover(t, { DISABLE_TELEMETRY: "0" })).got.DISABLE_TELEMETRY, "0");
	});

	it("says why it failed, in the CLI's words", async (t) => {
		await assert.rejects(discover(t, { FAKE_DISCOVERY: "fail" }), {
			message: "Claude Code model discovery failed: network down",
		});
	});

	it("quotes no secret the CLI printed, also where the quote is cut", async (t) => {
		const said = `token ${LEAKED_SECRET} ${"x ".repeat(230)}`;
		await assert.rejects(discover(t, { FAKE_DISCOVERY: "fail", FAKE_STDERR: said }), (error: Error) => {
			assert.doesNotMatch(error.message, /s3cr3t/u);
			assert.match(error.message, /^Claude Code model discovery failed: token <redacted> x x/u);
			return true;
		});
	});

	it("ends a CLI that never answers", async (t) => {
		const command = await fakeClaudeCommand(await testFolder(t));
		const asked = discoverClaudeCatalog(
			{ PI_CLAUDE_CODE_COMMAND: command, FAKE_DISCOVERY: "silent" },
			undefined,
			500,
		);
		await assert.rejects(asked, { message: "Claude Code model discovery timed out" });
	});

	it("rejects for a command that can't start", { skip: process.platform === "win32" }, async (t) => {
		const command = join(await testFolder(t), "broken");
		await writeFile(command, "#!/nowhere/interpreter\n");
		await chmod(command, 0o755);
		await assert.rejects(discoverClaudeCatalog({ PI_CLAUDE_CODE_COMMAND: command }), { code: "ENOENT" });
	});
});
