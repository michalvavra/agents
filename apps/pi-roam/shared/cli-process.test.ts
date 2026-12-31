// Running a CLI, ending it with everything it started, and how Windows starts one. With real processes, except for
// Windows' launches, which are only built and read.

import "./test-home.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { buildCliLaunch, killCliProcessTree, runCliCommand, spawnCliProcess } from "./cli-process.ts";

const posixOnly = process.platform === "win32" ? "POSIX process groups" : false;

/** Runs `script` in Node as the CLI. */
function runScript(script: string, options: Partial<Parameters<typeof runCliCommand>[2]> = {}) {
	return runCliCommand(process.execPath, ["-e", script], { timeoutMs: 20_000, ...options });
}

/** A CLI that starts a process of its own, which holds its output open, and prints that one's id. */
const PARENT_SCRIPT = `
	const { spawn } = require("node:child_process");
	const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
	console.log(child.pid);
	setInterval(() => {}, 1000);
`;

function isRunning(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function assertEnds(pid: number): Promise<void> {
	assert.ok(pid > 0, "no process id");
	for (let tries = 0; isRunning(pid); tries += 1) {
		assert.ok(tries < 200, `process ${pid} is still running`);
		await delay(25);
	}
}

// Side by side: each has processes of its own. The cases that mock `process.kill` come after, one at a time.
describe("a CLI's process", { concurrency: true }, () => {
	it("captures both outputs, the exit code, the environment and the folder", async () => {
		const script = `
			process.stdout.write(process.env.CLI_TEST + " " + process.cwd());
			process.stderr.write("problem");
			process.exitCode = 3;
		`;
		const result = await runScript(script, { env: { ...process.env, CLI_TEST: "žluť" }, cwd: import.meta.dirname });
		assert.deepEqual(result, {
			code: 3,
			stdout: `žluť ${import.meta.dirname}`,
			stderr: "problem",
			timedOut: false,
		});
	});

	it("rejects when the command can't start", async () => {
		await assert.rejects(runCliCommand("no-such-cli-command", [], { timeoutMs: 20_000 }), { code: "ENOENT" });
	});

	it("waits for output that comes after the exit", async () => {
		const late = `setTimeout(() => process.stdout.write("late"), 300)`;
		const result = await runScript(`
			const { spawn } = require("node:child_process");
			spawn(process.execPath, ["-e", ${JSON.stringify(late)}], { stdio: "inherit" }).unref();
			process.stdout.write("early ");
		`);
		assert.equal(result.stdout, "early late");
		assert.equal(result.code, 0);
	});

	it("keeps the first bytes of each output, whole characters only, and reads the rest", async () => {
		const script = `process.stdout.write("aé".repeat(500_000)); process.stderr.write("abcdef");`;
		const result = await runScript(script, { maxStdoutBytes: 5, maxStderrBytes: 6 });
		assert.deepEqual(result, { code: 0, stdout: "aéa", stderr: "abcdef", timedOut: false });
	});

	it("ends the whole process tree at the timeout, keeping the output so far", async () => {
		const result = await runScript(PARENT_SCRIPT, { timeoutMs: 1_500 });
		assert.equal(result.timedOut, true);
		assert.notEqual(result.code, 0);
		await assertEnds(Number(result.stdout));
	});

	it("ends what outlived the command at the timeout", { skip: posixOnly }, async () => {
		const result = await runScript(PARENT_SCRIPT.replace("setInterval(() => {}, 1000);\n", "child.unref();\n"), {
			timeoutMs: 1_500,
		});
		assert.equal(result.timedOut, true);
		assert.equal(result.code, 0);
		await assertEnds(Number(result.stdout));
	});

	it(
		"answers at the timeout when a process out of the tree's reach holds the output",
		{ skip: posixOnly },
		async () => {
			const script = PARENT_SCRIPT.replace('stdio: "inherit"', 'stdio: "inherit", detached: true');
			const result = await runScript(script, { timeoutMs: 1_500 });
			assert.equal(result.timedOut, true);
			process.kill(Number(result.stdout), "SIGKILL");
		},
	);

	it("rejects with the abort's reason, before the start and during the run", async () => {
		const reason = new Error("stopped");
		await assert.rejects(runScript("", { signal: AbortSignal.abort(reason) }), reason);
		const abort = new AbortController();
		const run = runScript(PARENT_SCRIPT, { signal: abort.signal });
		setTimeout(() => abort.abort(reason), 200);
		await assert.rejects(run, reason);
	});

	it("kills the process and its own processes", async () => {
		const child = spawnCliProcess(process.execPath, ["-e", PARENT_SCRIPT], { stdio: ["ignore", "pipe", "ignore"] });
		assert.ok(child.stdout);
		const [printed] = await once(child.stdout, "data");
		killCliProcessTree(child);
		await once(child, "close");
		await assertEnds(Number(printed));
		killCliProcessTree(child);
	});

	it("asks with SIGTERM first, and forces what ignores it", { skip: posixOnly }, async () => {
		const start = async (onTerm: string) => {
			const script = `process.on("SIGTERM", () => { ${onTerm} }); console.log("ready"); setInterval(() => {}, 1000);`;
			const child = spawnCliProcess(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "ignore"] });
			assert.ok(child.stdout);
			await once(child.stdout, "data");
			killCliProcessTree(child, { signal: "SIGTERM", forceAfterMs: 500 });
			return once(child, "close");
		};
		assert.deepEqual(await start("process.exit(7)"), [7, null]);
		assert.deepEqual(await start(""), [null, "SIGKILL"]);
	});
});

/** Starts a CLI that ends at once and leaves a process of its own, whose output is `stdout`; its id. */
async function startLeavingProcess() {
	const script = PARENT_SCRIPT.replace("setInterval(() => {}, 1000);\n", "child.unref();\n");
	const child = spawnCliProcess(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "ignore"] });
	assert.ok(child.stdout);
	const exited = once(child, "exit");
	const [printed] = await once(child.stdout, "data");
	await exited;
	return { child, left: Number(printed) };
}

it("signals nobody once the process has ended, whose id may be someone else's", { skip: posixOnly }, async (t) => {
	const { child, left } = await startLeavingProcess();
	const kill = t.mock.method(process, "kill");
	killCliProcessTree(child);
	killCliProcessTree(child, { signal: "SIGTERM", forceAfterMs: 1 });
	await delay(50);
	assert.equal(kill.mock.callCount(), 0);
	kill.mock.restore();
	killCliProcessTree(child, { afterExit: true });
	await assertEnds(left);
});

it("forces what ignored SIGTERM as the process exits, and signals nobody later", { skip: posixOnly }, async (t) => {
	const inner = `process.on("SIGTERM", () => {}); console.log(process.pid); setInterval(() => {}, 1000);`;
	const script = `
		require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(inner)}], { stdio: "inherit" });
		setInterval(() => {}, 1000);
	`;
	const child = spawnCliProcess(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "ignore"] });
	assert.ok(child.stdout);
	const [printed] = await once(child.stdout, "data");
	const kill = t.mock.method(process, "kill");
	killCliProcessTree(child, { signal: "SIGTERM", forceAfterMs: 300 });
	await once(child, "exit");
	const both = [
		[-child.pid!, "SIGTERM"],
		[-child.pid!, "SIGKILL"],
	];
	const signals = () => kill.mock.calls.map(({ arguments: args }) => args);
	assert.deepEqual(signals(), both, "forced at the exit");
	await delay(400);
	assert.deepEqual(signals(), both, "and not again when the time is up");
	kill.mock.restore();
	await assertEnds(Number(printed));
});

/** Arguments that break naive cmd.exe or PowerShell quoting. */
const HARD_ARGUMENTS = [
	"--status",
	"",
	"has space",
	"a&b|c<d>e^f",
	"(paren);*?",
	"100%PATH%!x!",
	"trailing\\",
	"C:\\Program Files\\x y\\",
	'quote"inside',
	'backslash\\"quote',
	'two\\\\"quote',
	"two trailing\\\\",
	"it's",
	JSON.stringify({ command: "C:\\Program Files\\node.exe", args: ["C:\\tmp dir\\server.mjs"] }),
];

/** Splits a command line as Windows programs do (CommandLineToArgvW). */
function parseWindowsArguments(line: string): string[] {
	const found: string[] = [];
	let current: string | undefined;
	let quoted = false;
	for (const [token, slashes = "", quote] of line.matchAll(/(\\*)(")|\\+|[^\\"]/gu)) {
		if (quote !== undefined) {
			current = (current ?? "") + "\\".repeat(Math.floor(slashes.length / 2));
			if (slashes.length % 2 === 1) current += '"';
			else quoted = !quoted;
		} else if (token === " " && !quoted) {
			if (current !== undefined) found.push(current);
			current = undefined;
		} else current = (current ?? "") + token;
	}
	return current === undefined ? found : [...found, current];
}

it("hands a .cmd shim its arguments unchanged through cmd.exe", () => {
	const launch = buildCliLaunch("C:\\my tools\\cli.CMD", HARD_ARGUMENTS, {
		platform: "win32",
		env: { ComSpec: "C:\\Windows\\cmd.exe" },
	});
	assert.equal(launch.file, "C:\\Windows\\cmd.exe");
	assert.equal(launch.windowsVerbatimArguments, true);
	assert.deepEqual(launch.args.slice(0, 3), ["/d", "/s", "/c"]);
	const line = launch.args[3]?.slice(1, -1) ?? "";
	const command = "C:\\my^ tools\\cli.CMD ";
	assert.ok(line.startsWith(command), line);
	const escaped = line.slice(command.length);
	// Between arguments a space stands alone; any other character cmd.exe acts on follows its caret.
	assert.doesNotMatch(escaped.replace(/\^./gu, "").replaceAll(" ", ""), /[()\][%!^"`<>&|;,*?]/u);
	assert.deepEqual(parseWindowsArguments(escaped.replace(/\^(.)/gu, "$1")), HARD_ARGUMENTS);
	const known = buildCliLaunch("cli.bat", ['a "b"\\'], { platform: "win32", env: { COMSPEC: "cmd" } });
	assert.equal(known.args[3], '"cli.bat ^"a^ \\^"b\\^"\\\\^""');
});

it("hands a .ps1 script its arguments as literals, and keeps its exit code", () => {
	const launch = buildCliLaunch("C:\\my tools\\cli.ps1", ["it's", "$env:PATH", ""], {
		platform: "win32",
		env: {},
		powershellExecutable: " C:\\pwsh.exe ",
	});
	assert.equal(launch.file, "C:\\pwsh.exe");
	assert.equal(launch.windowsVerbatimArguments, undefined);
	assert.equal(launch.args.at(-2), "-EncodedCommand");
	assert.equal(
		Buffer.from(launch.args.at(-1) ?? "", "base64").toString("utf16le"),
		"& 'C:\\my tools\\cli.ps1' 'it''s' '$env:PATH' ''; $ok = $?; if ($LASTEXITCODE) { exit $LASTEXITCODE }; if (-not $ok) { exit 1 }",
	);
	assert.equal(buildCliLaunch("cli.ps1", [], { platform: "win32", env: {} }).file, "powershell.exe");
});

it("starts any other command as it is", () => {
	const args = HARD_ARGUMENTS;
	assert.deepEqual(buildCliLaunch("C:\\cli.exe", args, { platform: "win32" }), { file: "C:\\cli.exe", args });
	assert.deepEqual(buildCliLaunch("/bin/cli.cmd", args, { platform: "darwin" }), { file: "/bin/cli.cmd", args });
});
