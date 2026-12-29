// Finding the Antigravity CLI and asking it for its version and models.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ANTIGRAVITY_COMMAND_ENV } from "../own.ts";
import { type AgyModel, parseAgyModels } from "./agy-models.ts";
import { agyPlan } from "./agy-plan.ts";
import { killProcessTree, spawnDetached } from "./process-tree.ts";
import { redactText } from "./redact.ts";

const OUTPUT_CAP = 1024 * 1024;
const VERSION_TIMEOUT_MS = 10_000;
const MODELS_TIMEOUT_MS = 30_000;

type Env = Readonly<Record<string, string | undefined>>;

/** What one check of the CLI found. `listed`: whether it gave its models; false with `loggedIn` when it failed. */
export type AgyCheck = {
	readonly available: boolean;
	readonly loggedIn: boolean;
	readonly listed: boolean;
	readonly command?: string;
	readonly version?: string;
	/** The account's email address. */
	readonly account?: string;
	readonly plan?: string;
	readonly detail?: string;
	readonly models: readonly AgyModel[];
};

function isExecutable(file: string): boolean {
	try {
		fs.accessSync(file, fs.constants.X_OK);
		return fs.statSync(file).isFile();
	} catch {
		return false;
	}
}

/** The CLI's path: `PI_ANTIGRAVITY_COMMAND`, else `agy` on `PATH`, else where its installer puts it. */
export function findAgy(env: Env = process.env): string | undefined {
	const named = env[ANTIGRAVITY_COMMAND_ENV] || "agy";
	if (path.isAbsolute(named)) return isExecutable(named) ? named : undefined;
	const names = process.platform === "win32" ? [`${named}.exe`, `${named}.cmd`, named] : [named];
	const folders = (env.PATH ?? "").split(path.delimiter).filter((folder) => folder !== "");
	for (const folder of [...folders, path.join(os.homedir(), ".local", "bin")]) {
		for (const name of names) {
			const file = path.join(folder, name);
			if (isExecutable(file)) return file;
		}
	}
	return undefined;
}

/**
 * The environment of an agy process: `env` without the SSH session variables. Over SSH agy takes the machine for a
 * headless one and ignores the login in the desktop's keychain.
 */
export function agyEnvironment(env: Env = process.env): NodeJS.ProcessEnv {
	const { SSH_CONNECTION: _connection, SSH_CLIENT: _client, SSH_TTY: _tty, ...rest } = env;
	return rest;
}

/** One run of the CLI, its output captured. */
export type Run = {
	readonly code: number | null;
	readonly stdout: string;
	readonly stderr: string;
	readonly timedOut: boolean;
};

export function runAgy(
	command: string,
	args: string[],
	env: Env,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<Run> {
	return new Promise((resolve, reject) => {
		signal?.throwIfAborted();
		const child = spawn(command, args, {
			stdio: ["ignore", "pipe", "pipe"],
			env: agyEnvironment(env),
			detached: spawnDetached,
			windowsHide: true,
		});
		let stdout = "";
		let stderr = "";
		let timedOut = false;
		const kill = () => killProcessTree(child, "SIGKILL");
		const timer = setTimeout(() => {
			timedOut = true;
			kill();
		}, timeoutMs);
		signal?.addEventListener("abort", kill, { once: true });
		const settle = () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", kill);
		};
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			stdout = (stdout + chunk).slice(0, OUTPUT_CAP);
		});
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			stderr = (stderr + chunk).slice(0, OUTPUT_CAP);
		});
		child.on("error", (error) => {
			settle();
			reject(error);
		});
		child.on("close", (code) => {
			settle();
			resolve({ code, stdout, stderr, timedOut });
		});
	});
}

const LOGGED_OUT =
	/(?:please|need to|must)\s+(?:log|sign)\s+in|not\s+(?:logged|signed)\s+in|authentication\s+required/i;

/** Checks the CLI: whether it is there, whether it is logged in, and its models. Throws only when `signal` aborts. */
export async function checkAgy(env: Env = process.env, signal?: AbortSignal): Promise<AgyCheck> {
	const command = findAgy(env);
	if (command === undefined) return { available: false, loggedIn: false, listed: false, models: [] };
	let version: string | undefined;
	let account: string | undefined;
	const failed = (output: string): AgyCheck => {
		const detail = redactText(output).trim().slice(0, 300);
		return { available: true, loggedIn: true, listed: false, command, version, account, detail, models: [] };
	};
	try {
		const asked = await runAgy(command, ["--version"], env, VERSION_TIMEOUT_MS, signal);
		version = asked.code === 0 ? asked.stdout.trim().split(/\r?\n/)[0] : undefined;
		const login = await runAgy(command, ["login", "--status"], env, VERSION_TIMEOUT_MS, signal);
		account = /signed in as (\S+@\S+)/i.exec(login.stdout)?.[1];
		const listed = await runAgy(command, ["models"], env, MODELS_TIMEOUT_MS, signal);
		signal?.throwIfAborted();
		if (listed.timedOut) return failed("`agy models` timed out.");
		const models = listed.code === 0 ? parseAgyModels(listed.stdout) : [];
		if (models.length > 0) {
			const plan = await agyPlan(command, agyEnvironment(env), signal);
			return { available: true, loggedIn: true, listed: true, command, version, account, plan, models };
		}
		const output = `${listed.stderr}\n${listed.stdout}`;
		if (LOGGED_OUT.test(output)) {
			return { available: true, loggedIn: false, listed: false, command, version, models: [] };
		}
		return failed(output.trim() === "" ? "`agy models` listed no models." : output);
	} catch (error) {
		signal?.throwIfAborted();
		return failed(error instanceof Error ? error.message : String(error));
	}
}
