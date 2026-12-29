// Running a model provider's official CLI: launching it (Windows shims too), ending it with everything it started, and
// capturing the output of one command. The only module that knows how each platform does these.

import { type ChildProcess, type SpawnOptions, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { win32 } from "node:path";

const DEFAULT_OUTPUT_CAP_BYTES = 1024 * 1024;
/** How long a killed command's output may stay open, held by a process the kill didn't reach. */
const KILLED_OUTPUT_GRACE_MS = 1_000;

type CliEnvironment = Readonly<Record<string, string | undefined>>;

/** How to start a CLI. */
export type CliSpawnOptions = Pick<SpawnOptions, "cwd" | "stdio"> & {
	/** The whole environment; by default this process's. */
	readonly env?: CliEnvironment;
	/** The PowerShell that runs a `.ps1` on Windows; by default `pwsh`, else `powershell`, from `PATH`. */
	readonly powershellExecutable?: string;
};

/** What `spawn` takes to start a CLI on one platform. */
export type CliLaunch = {
	readonly file: string;
	readonly args: readonly string[];
	/** Set when `args` are already escaped and Node must not quote them again. */
	readonly windowsVerbatimArguments?: boolean;
};

/** Windows names its variables in any case (`Path`), which a copy of `process.env` no longer looks up. */
function windowsEnvValue(env: CliEnvironment, name: string): string | undefined {
	const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === name);
	return key === undefined ? undefined : env[key];
}

// cmd.exe parses the whole `/c` string before the program does, so each token is quoted for the program's parser
// (CommandLineToArgvW) and then escaped for cmd.exe. The rules follow https://qntm.org/cmd.
const CMD_META_CHARS = /([()\][%!^"`<>&|;, *?])/gu;

function escapeCmdArgument(value: string): string {
	// Backslashes before a quote, the closing one included, are doubled for the program to read them as they were.
	const quoted = `"${value.replace(/(\\*)"/gu, '$1$1\\"').replace(/(\\+)$/u, "$1$1")}"`;
	return quoted.replace(CMD_META_CHARS, "^$1");
}

function quotePowerShellLiteral(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

/** PowerShell 7 first: it hands embedded quotes on to native programs, which Windows PowerShell drops. */
function findPowerShell(env: CliEnvironment): string {
	const folders = (windowsEnvValue(env, "PATH") ?? "").split(win32.delimiter).filter((folder) => folder !== "");
	for (const name of ["pwsh.exe", "powershell.exe"]) {
		const file = folders.map((folder) => win32.join(folder, name)).find((candidate) => existsSync(candidate));
		if (file !== undefined) return file;
	}
	return "powershell.exe";
}

/**
 * How `platform` starts `command`: a `.cmd` or `.bat` through cmd.exe and a `.ps1` through PowerShell, on Windows; any
 * other command as it is.
 */
export function buildCliLaunch(
	command: string,
	args: readonly string[],
	options: Pick<CliSpawnOptions, "env" | "powershellExecutable"> & { readonly platform?: NodeJS.Platform } = {},
): CliLaunch {
	const { env = process.env, platform = process.platform, powershellExecutable } = options;
	if (platform !== "win32") return { file: command, args };
	if (/\.(?:cmd|bat)$/iu.test(command)) {
		const line = [command.replace(CMD_META_CHARS, "^$1"), ...args.map(escapeCmdArgument)].join(" ");
		const file = windowsEnvValue(env, "COMSPEC") || process.env.COMSPEC || "cmd.exe";
		return { file, args: ["/d", "/s", "/c", `"${line}"`], windowsVerbatimArguments: true };
	}
	if (/\.ps1$/iu.test(command)) {
		// PowerShell alone would exit with 0 or 1, whatever the script's code.
		const script = [
			["&", ...[command, ...args].map(quotePowerShellLiteral)].join(" "),
			"$ok = $?",
			"if ($LASTEXITCODE) { exit $LASTEXITCODE }",
			"if (-not $ok) { exit 1 }",
		].join("; ");
		// Encoded, the script's quotes never meet Windows' command line parser.
		const encoded = Buffer.from(script, "utf16le").toString("base64");
		const flags = ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand"];
		return { file: powershellExecutable?.trim() || findPowerShell(env), args: [...flags, encoded] };
	}
	return { file: command, args };
}

/** Starts a CLI. On POSIX it leads its own process group, without a terminal, for `killCliProcessTree` to end whole. */
export function spawnCliProcess(command: string, args: readonly string[], options: CliSpawnOptions = {}): ChildProcess {
	const { cwd, env = process.env, stdio } = options;
	const launch = buildCliLaunch(command, args, options);
	return spawn(launch.file, launch.args, {
		cwd,
		env: { ...env },
		stdio,
		detached: process.platform !== "win32",
		windowsHide: true,
		windowsVerbatimArguments: launch.windowsVerbatimArguments,
	});
}

/** How to end a CLI. */
export type CliKillOptions = {
	/** The first signal, by default SIGKILL. Windows has none: there the tree always ends at once. */
	readonly signal?: NodeJS.Signals;
	/** Sends SIGKILL to whatever is left, this long after `signal` or once the process exits. Keeps nothing running. */
	readonly forceAfterMs?: number;
	/**
	 * Also ends, with SIGKILL, what a process that has ended left running in its group (POSIX). Only for a moment when
	 * the group's id is surely still its own: at the process's `exit`, or while something of its group is known to run.
	 */
	readonly afterExit?: boolean;
};

function signalProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
	try {
		if (child.pid !== undefined) process.kill(-child.pid, signal);
	} catch {
		// No such group: it has ended, or the child was started without one.
		child.kill(signal);
	}
}

/**
 * Ends a process of `spawnCliProcess` and everything it started. Never throws. Once the process has ended it does
 * nothing, unless `afterExit` says so: the system may have given its id, and so its group's, to someone else.
 */
export function killCliProcessTree(child: ChildProcess, options: CliKillOptions = {}): void {
	const { signal = "SIGKILL", forceAfterMs, afterExit = false } = options;
	if (child.pid === undefined) return;
	const exited = child.exitCode !== null || child.signalCode !== null;
	if (process.platform === "win32") {
		if (exited) return;
		const killer = spawn("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true });
		killer.on("error", () => child.kill());
		killer.unref();
		return;
	}
	if (exited) {
		if (afterExit) signalProcessGroup(child, "SIGKILL");
		return;
	}
	signalProcessGroup(child, signal);
	if (forceAfterMs === undefined || signal === "SIGKILL") return;
	// At the exit at the latest: what is left then can't be told from a stranger's group later.
	const force = () => {
		clearTimeout(timer);
		child.off("exit", force);
		signalProcessGroup(child, "SIGKILL");
	};
	const timer = setTimeout(force, forceAfterMs).unref();
	child.once("exit", force);
}

/** How to run one command of a CLI. */
export type CliCommandOptions = Omit<CliSpawnOptions, "stdio"> & {
	readonly timeoutMs: number;
	readonly signal?: AbortSignal;
	/** The most bytes kept of stdout, from its start; 1 MiB by default. The rest is read and dropped. */
	readonly maxStdoutBytes?: number;
	/** The same for stderr. */
	readonly maxStderrBytes?: number;
};

/** What one command of a CLI did. */
export type CliCommandResult = {
	/** `null` when a signal ended it. */
	readonly code: number | null;
	readonly stdout: string;
	readonly stderr: string;
	readonly timedOut: boolean;
};

/** Keeps the first `maxBytes` of a stream. Answers how to read them as text. */
function captureCliOutput(stream: NodeJS.ReadableStream | null, maxBytes: number): () => string {
	const chunks: Buffer[] = [];
	let room = maxBytes;
	stream?.on("data", (chunk: Buffer) => {
		if (room > 0) chunks.push(chunk.subarray(0, room));
		room -= chunk.length;
	});
	// Streaming leaves out a character the cap cut in two.
	return () => new TextDecoder().decode(Buffer.concat(chunks), { stream: room < 0 });
}

/**
 * Runs one command of a CLI, without input, and answers once its output has closed: at its exit, the last of the output
 * may still be on its way. The timeout and `signal` end its whole process tree; then the answer says `timedOut`, or the
 * promise rejects with the signal's reason. Also rejects when the command can't start.
 */
export async function runCliCommand(
	command: string,
	args: readonly string[],
	options: CliCommandOptions,
): Promise<CliCommandResult> {
	const { timeoutMs, signal, maxStdoutBytes, maxStderrBytes, ...spawnOptions } = options;
	signal?.throwIfAborted();
	const child = spawnCliProcess(command, args, { ...spawnOptions, stdio: ["ignore", "pipe", "pipe"] });
	const stdout = captureCliOutput(child.stdout, maxStdoutBytes ?? DEFAULT_OUTPUT_CAP_BYTES);
	const stderr = captureCliOutput(child.stderr, maxStderrBytes ?? DEFAULT_OUTPUT_CAP_BYTES);
	let timedOut = false;
	let grace: NodeJS.Timeout | undefined;
	const kill = () => {
		// The output is still open, so what holds it, and with it the group, outlived a command that has ended.
		killCliProcessTree(child, { afterExit: true });
		grace ??= setTimeout(() => {
			child.stdout?.destroy();
			child.stderr?.destroy();
		}, KILLED_OUTPUT_GRACE_MS);
	};
	const timer = setTimeout(() => {
		timedOut = true;
		kill();
	}, timeoutMs);
	signal?.addEventListener("abort", kill, { once: true });
	try {
		const code = await new Promise<number | null>((resolve, reject) => {
			child.once("error", reject);
			child.once("close", resolve);
		});
		signal?.throwIfAborted();
		return { code, stdout: stdout(), stderr: stderr(), timedOut };
	} finally {
		clearTimeout(timer);
		clearTimeout(grace);
		signal?.removeEventListener("abort", kill);
	}
}
