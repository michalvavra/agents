// The model catalog probe against the fake CLI: the rows it answers, the person's privacy choices kept, and its
// failures. A real process, since the environment it gets is the point.

import assert from "node:assert/strict";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { discoverClaudeCatalog } from "../claude-discovery.ts";
import { fakeClaudeCommand, LEAKED_SECRET, testFolder } from "./claude-fixture.ts";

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

	for (const name of PRIVACY_FLAGS) {
		it(`honors inherited ${name}`, async (t) => {
			const { values, got } = await discover(t, { [name]: "1" });
			assert.deepEqual(values, PUBLIC_MODELS);
			assert.equal(got[name], "1");
		});
	}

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
