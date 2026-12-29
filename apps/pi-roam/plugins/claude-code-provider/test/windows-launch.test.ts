// How Claude Code is started from Windows' launchers (`.cmd`, `.ps1`) and as a program of its own: every argument whole,
// and a launcher's failure told apart from a logout. The Windows cases run on Windows only.

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { runCliCommand } from "../../../shared/cli-process.ts";
import { type ClaudeCliCheck, checkClaudeCli } from "../claude-cli.ts";
import { fakeTurn, testFolder, testPool, userFrame } from "./claude-fixture.ts";

const win32 = process.platform === "win32";
const skip = win32 ? false : "Windows-only launcher behavior";

const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => !!entry[1]));

const STATUS_JSON = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "max" });

/** Arguments that break naive cmd.exe or PowerShell quoting. */
const ARGUMENT_MATRIX: string[][] = [
	["auth", "status"],
	["has space"],
	["a&b"],
	["a|b"],
	["a<b>c"],
	["a^b"],
	["(paren)"],
	["semi;colon"],
	["star*?"],
	["trailing\\"],
	['quote"inside'],
	['backslash\\"quote'],
	[""],
	["100%PATH%"],
	["C:\\Program Files\\x y\\z.json"],
	[
		"--mcp-config",
		JSON.stringify({
			mcpServers: { pi: { command: "C:\\Program Files\\node.exe", args: ["C:\\tmp dir\\server.mjs"] } },
		}),
	],
];

/** Arguments that specifically stress argv reconstruction; used for the slower hosts. */
const SHORT_MATRIX = ARGUMENT_MATRIX.filter((_, index) => [1, 9, 10, 12, 13, 15].includes(index));

async function writeEchoScripts(root: string): Promise<{ cmd: string; ps1: string }> {
	const script = join(root, "echo args.cjs");
	await writeFile(script, "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n", "utf8");
	const cmd = join(root, "claude shim.cmd");
	await writeFile(cmd, `@ECHO off\r\n"${process.execPath}" "${script}" %*\r\n`, "utf8");
	const ps1 = join(root, "claude shim.ps1");
	await writeFile(ps1, `[Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject @($args)))\r\n`, "utf8");
	return { cmd, ps1 };
}

function received(stdout: string): string[] {
	const text = stdout.trim();
	assert.notEqual(text, "", "the shim printed no arguments");
	const parsed: unknown = JSON.parse(text);
	return Array.isArray(parsed) ? (parsed as string[]) : [parsed as string];
}

async function assertArguments(
	executable: string,
	cases: string[][],
	{ powershellExecutable, leading = 0 }: { powershellExecutable?: string; leading?: number } = {},
): Promise<void> {
	for (const args of cases) {
		const result = await runCliCommand(executable, args, { env, timeoutMs: 20_000, powershellExecutable });
		assert.equal(result.code, 0, `${executable} failed: ${result.stderr}`);
		assert.deepEqual(received(result.stdout), args.slice(leading), `${executable} mangled ${JSON.stringify(args)}`);
	}
}

/** Why `check` is unreadable; fails for any other. */
function unreadableDetail(check: ClaudeCliCheck): string {
	assert.equal(check.kind, "unreadable");
	return check.kind === "unreadable" ? check.detail : "";
}

describe("starting Claude Code", () => {
	it("launches a .cmd shim from a path with spaces and preserves every argument", { skip }, async (t) => {
		const root = await testFolder(t);
		const { cmd } = await writeEchoScripts(root);
		await assertArguments(cmd, ARGUMENT_MATRIX);
	});

	it("launches a .ps1 script through PowerShell and preserves every argument", { skip }, async (t) => {
		const root = await testFolder(t);
		const { ps1 } = await writeEchoScripts(root);

		// Default host resolution (PowerShell 7 when installed, else Windows PowerShell).
		await assertArguments(ps1, ARGUMENT_MATRIX);

		// An explicitly configured host wins and works for both installed hosts.
		for (const host of ["powershell.exe", "pwsh"]) {
			let available = true;
			try {
				await runCliCommand(host, ["-NoLogo", "-NoProfile", "-Command", "exit 0"], { env, timeoutMs: 20_000 });
			} catch {
				available = false;
			}
			if (!available) continue;
			await assertArguments(ps1, SHORT_MATRIX, { powershellExecutable: host });
		}
	});

	it("reports Claude Code status through a .cmd shim", { skip }, async (t) => {
		const root = await testFolder(t);
		const status = join(root, "claude status.cmd");
		await writeFile(status, `@ECHO off\r\necho ${STATUS_JSON}\r\n`, "utf8");

		const result = await checkClaudeCli({ ...env, PI_CLAUDE_CODE_COMMAND: status });
		assert.deepEqual([result.kind, result.kind === "signedIn" && result.plan], ["signedIn", "max"]);
		assert.equal(result.kind === "signedIn" && result.command, status);
	});

	it("reports Claude Code status through a .ps1 script", { skip }, async (t) => {
		const root = await testFolder(t);
		const status = join(root, "claude status.ps1");
		await writeFile(status, `[Console]::Out.WriteLine('${STATUS_JSON}')\r\n`, "utf8");

		const result = await checkClaudeCli({ ...env, PI_CLAUDE_CODE_COMMAND: status });
		assert.deepEqual([result.kind, result.kind === "signedIn" && result.command], ["signedIn", status]);
	});

	it("reports a failed status process as a diagnostic, not as a logout", { skip }, async (t) => {
		const root = await testFolder(t);

		const crashing = join(root, "crashing.cmd");
		await writeFile(crashing, `@ECHO off\r\n>&2 echo boom\r\nexit /b 3\r\n`, "utf8");
		const crashStatus = await checkClaudeCli({ ...env, PI_CLAUDE_CODE_COMMAND: crashing });
		assert.match(unreadableDetail(crashStatus), /exit 3.*boom/u);

		// PowerShell must forward the script's exit code instead of collapsing it to 1.
		const crashingPs1 = join(root, "crashing.ps1");
		await writeFile(crashingPs1, `[Console]::Error.WriteLine('boom')\r\nexit 3\r\n`, "utf8");
		const ps1Status = await checkClaudeCli({ ...env, PI_CLAUDE_CODE_COMMAND: crashingPs1 });
		assert.match(unreadableDetail(ps1Status), /exit 3/u);

		const garbage = join(root, "garbage.cmd");
		await writeFile(garbage, `@ECHO off\r\necho not-json-at-all\r\n`, "utf8");
		const garbageStatus = await checkClaudeCli({ ...env, PI_CLAUDE_CODE_COMMAND: garbage });
		assert.match(unreadableDetail(garbageStatus), /not-json-at-all/u);

		// A genuinely logged-out Claude Code is still reported as a login problem.
		const loggedOut = join(root, "logged-out.cmd");
		await writeFile(loggedOut, `@ECHO off\r\necho {"loggedIn":false}\r\nexit /b 1\r\n`, "utf8");
		const loggedOutStatus = await checkClaudeCli({ ...env, PI_CLAUDE_CODE_COMMAND: loggedOut });
		assert.deepEqual(loggedOutStatus, { kind: "signedOut", command: loggedOut });

		// A shell that cannot be spawned is a diagnostic as well.
		const spawnFailure = await checkClaudeCli({
			...env,
			PI_CLAUDE_CODE_COMMAND: crashing,
			COMSPEC: join(root, "missing cmd.exe"),
		});
		assert.match(unreadableDetail(spawnFailure), /status check failed/iu);

		// A command that does not exist is still an installation problem.
		const unspawnable = await checkClaudeCli({
			...env,
			PI_CLAUDE_CODE_COMMAND: join(root, "missing.cmd"),
		});
		assert.deepEqual(unspawnable, { kind: "missing" });
	});

	it("readiness errors surface the status diagnostic instead of a login hint", { skip }, async (t) => {
		const root = await testFolder(t);
		const crashing = join(root, "broken status.cmd");
		await writeFile(crashing, `@ECHO off\r\n>&2 echo shim exploded\r\nexit /b 7\r\n`, "utf8");

		await assert.rejects(testPool(t).run(fakeTurn(crashing, [userFrame("hello")])), /exit 7[\s\S]*shim exploded/iu);
	});

	it("spawns native executables directly without shell argument rewriting", async (t) => {
		const root = await testFolder(t);
		const script = join(root, "echo native args.cjs");
		await writeFile(script, "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n", "utf8");
		await assertArguments(
			process.execPath,
			ARGUMENT_MATRIX.map((args) => [script, ...args]),
			{ leading: 1 },
		);
	});
});
