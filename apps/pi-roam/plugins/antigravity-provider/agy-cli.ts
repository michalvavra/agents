// The Antigravity CLI on this machine: where it is, the environment it runs in, and one captured command of it.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type CliCommandResult, runCliCommand } from "../../shared/cli-process.ts";
import { ANTIGRAVITY_COMMAND_ENV } from "./own.ts";

const OUTPUT_CAP_BYTES = 1024 * 1024;

/** Environment variables, as `process.env` has them. */
export type AgyEnvironment = Readonly<Record<string, string | undefined>>;

function isExecutableFile(file: string): boolean {
	try {
		fs.accessSync(file, fs.constants.X_OK);
		return fs.statSync(file).isFile();
	} catch {
		return false;
	}
}

/** The CLI's path: `PI_ANTIGRAVITY_COMMAND`, else `agy` on `PATH`, else where its installer puts it. */
export function findAgyCommand(env: AgyEnvironment): string | undefined {
	const named = env[ANTIGRAVITY_COMMAND_ENV] || "agy";
	if (path.isAbsolute(named)) return isExecutableFile(named) ? named : undefined;
	const names = process.platform === "win32" ? [`${named}.exe`, `${named}.cmd`, named] : [named];
	// Windows spells it `Path`, which a copy of `process.env` no longer answers to `PATH`.
	const folders = (env.PATH ?? env.Path ?? "").split(path.delimiter).filter((folder) => folder !== "");
	return [...folders, path.join(os.homedir(), ".local", "bin")]
		.flatMap((folder) => names.map((name) => path.join(folder, name)))
		.find(isExecutableFile);
}

/** The CLI's path, or an error a person can act on. */
export function requireAgyCommand(env: AgyEnvironment): string {
	const command = findAgyCommand(env);
	if (command === undefined) throw new Error("The Antigravity CLI (agy) was not found.");
	return command;
}

/**
 * The environment of an agy process: `env` without the SSH session variables. Over SSH agy takes the machine for a
 * headless one and ignores the login in the desktop's keychain.
 */
export function agyEnvironment(env: AgyEnvironment): AgyEnvironment {
	const { SSH_CONNECTION: _connection, SSH_CLIENT: _client, SSH_TTY: _tty, ...rest } = env;
	return rest;
}

/** How to run one command of the CLI. */
export type AgyCommandOptions = {
	readonly env: AgyEnvironment;
	readonly timeoutMs: number;
	readonly signal?: AbortSignal;
};

/** Runs one command of the CLI at `command`, its output captured. Rejects with the signal's reason once it aborts. */
export function runAgyCommand(
	command: string,
	args: readonly string[],
	{ env, timeoutMs, signal }: AgyCommandOptions,
): Promise<CliCommandResult> {
	return runCliCommand(command, args, {
		env: agyEnvironment(env),
		timeoutMs,
		signal,
		maxStdoutBytes: OUTPUT_CAP_BYTES,
		maxStderrBytes: OUTPUT_CAP_BYTES,
	});
}
