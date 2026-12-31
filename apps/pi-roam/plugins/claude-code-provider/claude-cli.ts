// What the Claude Code CLI on this machine is asked: where it is, whose login it holds, its version, and the models its
// account may use. A CLI that fails is told apart from one that is logged out, so a broken launcher never reads as a
// missing sign-in. The models are the rows of its own model picker, which its `initialize` control request answers: no
// conversation and no generation request is sent.

import { once } from "node:events";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { delimiter, extname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { type CliCommandResult, killCliProcessTree, runCliCommand, spawnCliProcess } from "../../shared/cli-process.ts";
import { appendForRedaction, redactedEnd, redactedErrorText } from "../../shared/secret-redaction.ts";
import {
	type ClaudeEnvironment,
	claudeCommandEnvironment,
	claudeDiscoveryEnvironment,
	claudeEnvValue,
} from "./claude-environment.ts";
import { type ClaudeCatalogRow, claudeCatalogRowOf } from "./claude-models.ts";
import { CLAUDE_COMMAND_ENV, CLAUDE_POWERSHELL_ENV } from "./own.ts";

/** What to do without Claude Code, for errors and logs. */
export const CLAUDE_INSTALL_HINT =
	"Claude Code is not installed. Install it with `npm install -g @anthropic-ai/claude-code` " +
	"or set PI_CLAUDE_CODE_COMMAND to the executable.";

/** What to do when Claude Code is logged out, for errors and logs. */
export const CLAUDE_LOGIN_HINT = "Claude Code is installed but not logged in. Run `claude auth login` and try again.";

/** How long one CLI command may take. */
const COMMAND_TIMEOUT_MS = 20_000;

/** How much of a failed command's output an error quotes. */
const QUOTED_OUTPUT_CHARS = 500;

/** What a check of the CLI found. */
export type ClaudeCliCheck =
	| { readonly kind: "missing" }
	/** It couldn't say whether it is logged in: it didn't start, failed, or answered something else. */
	| { readonly kind: "unreadable"; readonly command?: string; readonly detail: string }
	| { readonly kind: "signedOut"; readonly command: string }
	| {
			readonly kind: "signedIn";
			readonly command: string;
			/** The account's email address. */
			readonly account?: string;
			/** The subscription ("max"); none for a login that is billed by use. */
			readonly plan?: string;
			/** The subscription with its size ("max_20x"). */
			readonly planTier?: string;
	  };

/** The configured command, as the person wrote it: a name or a path. */
export function configuredClaudeCommand(env: ClaudeEnvironment): string {
	return claudeEnvValue(env, CLAUDE_COMMAND_ENV) || "claude";
}

/** The files `command` may be, in the order the system tries them. */
function commandCandidates(command: string, env: ClaudeEnvironment): string[] {
	if (isAbsolute(command) || /[/\\]/u.test(command)) return [resolve(command)];
	const folders = (claudeEnvValue(env, "PATH") ?? "").split(delimiter).filter((folder) => folder !== "");
	if (process.platform !== "win32") return folders.map((folder) => join(folder, command));
	const suffixes = extname(command) ? [""] : (claudeEnvValue(env, "PATHEXT") || ".COM;.EXE;.BAT;.CMD").split(";");
	return folders.flatMap((folder) => suffixes.map((suffix) => join(folder, command + suffix)));
}

/** The Claude Code executable `env` selects; `undefined` when there is none. */
export async function findClaudeCommand(env: ClaudeEnvironment): Promise<string | undefined> {
	const mode = process.platform === "win32" ? constants.F_OK : constants.X_OK;
	for (const candidate of commandCandidates(configuredClaudeCommand(env), env)) {
		try {
			await access(candidate, mode);
			return candidate;
		} catch {
			// Not this one: the next folder of `PATH` may have it.
		}
	}
	return undefined;
}

/** The PowerShell the person chose for a `.ps1` command, if any. */
export function claudePowerShell(env: ClaudeEnvironment): string | undefined {
	return claudeEnvValue(env, CLAUDE_POWERSHELL_ENV);
}

/** Runs `claude <args>` to its end, without an API key in its environment. */
function runClaudeCommand(
	command: string,
	args: readonly string[],
	env: ClaudeEnvironment,
	signal: AbortSignal | undefined,
): Promise<CliCommandResult> {
	return runCliCommand(command, args, {
		env: claudeCommandEnvironment(env),
		powershellExecutable: claudePowerShell(env),
		timeoutMs: COMMAND_TIMEOUT_MS,
		signal,
	});
}

/** The JSON object `claude auth status` printed, after whatever a launcher printed before it. */
function parseAuthStatus(stdout: string): Readonly<Record<string, unknown>> | undefined {
	const start = stdout.indexOf("{");
	if (start < 0) return undefined;
	try {
		// Text starting with "{" parses to an object or throws; its fields are checked where they are read.
		return JSON.parse(stdout.slice(start)) as Record<string, unknown>;
	} catch {
		return undefined;
	}
}

function outputTail(text: string): string {
	// Everyone let in on the provider reads this. One more than is quoted says whether something was cut off.
	const tail = redactedEnd(text.trim(), QUOTED_OUTPUT_CHARS + 1);
	return tail.length > QUOTED_OUTPUT_CHARS ? `...${tail.slice(1)}` : tail;
}

/** Why `result`, which held no status, is no answer. */
function unreadableDetail({ code, stdout, stderr, timedOut }: CliCommandResult): string {
	if (timedOut) return `Claude Code status check failed: no answer in ${COMMAND_TIMEOUT_MS / 1000} s`;
	const exit = code === null ? "ended by a signal" : `exit ${code}`;
	const output = outputTail(stdout) || outputTail(stderr) || "(no output)";
	return `Claude Code status check failed (${exit}): unexpected auth status output: ${output}`;
}

const optionalText = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** Finds the CLI and asks for its login. Rejects only when `signal` ends it. */
export async function checkClaudeCli(env: ClaudeEnvironment, signal?: AbortSignal): Promise<ClaudeCliCheck> {
	const command = await findClaudeCommand(env);
	if (command === undefined) return { kind: "missing" };
	let result: CliCommandResult;
	try {
		result = await runClaudeCommand(command, ["auth", "status"], env, signal);
	} catch (error) {
		if (signal?.aborted) throw error;
		return { kind: "unreadable", command, detail: `Claude Code status check failed: ${redactedErrorText(error)}` };
	}
	// Claude Code answers a logout as JSON too, sometimes with a failing exit code: only the JSON counts.
	const status = parseAuthStatus(result.stdout);
	if (status === undefined) return { kind: "unreadable", command, detail: unreadableDetail(result) };
	if (status.loggedIn !== true) return { kind: "signedOut", command };
	return {
		kind: "signedIn",
		command,
		account: optionalText(status.email),
		plan: optionalText(status.subscriptionType),
		planTier: optionalText(status.planTier),
	};
}

/** The version of Claude Code at `command`; `undefined` when it doesn't say. Rejects only when `signal` ends it. */
export async function readClaudeVersion(
	command: string,
	env: ClaudeEnvironment,
	signal?: AbortSignal,
): Promise<string | undefined> {
	try {
		const { stdout } = await runClaudeCommand(command, ["--version"], env, signal);
		return /\d+\.\d+\.\d+\S*/u.exec(stdout)?.[0];
	} catch (error) {
		if (signal?.aborted) throw error;
		return undefined;
	}
}

/** The plan of `check` for people: `max_20x` is "Max 20x"; `undefined` without a subscription. */
export function claudePlanName(check: ClaudeCliCheck): string | undefined {
	if (check.kind !== "signedIn") return undefined;
	return (check.planTier ?? check.plan)
		?.split("_")
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join(" ");
}

/** How long the CLI may take to answer. */
const DISCOVERY_TIMEOUT_MS = 20_000;

/** How much of the end of the CLI's stderr an error quotes. */
const QUOTED_STDERR_CHARS = 500;

const REQUEST_ID = "pi-models";

/** A process of its own that keeps no session, reads no settings and has no tools. */
const DISCOVERY_ARGS = [
	"-p",
	"--input-format",
	"stream-json",
	"--output-format",
	"stream-json",
	"--verbose",
	"--model",
	"default",
	"--tools",
	"",
	"--setting-sources",
	"",
	"--strict-mcp-config",
	"--disable-slash-commands",
	"--permission-mode",
	"dontAsk",
	"--permission-prompts",
	"none",
	"--no-session-persistence",
	"--mcp-config",
	JSON.stringify({ mcpServers: {} }),
];

/** The request, then a message that asks for no answer: Claude Code ends once its input did. */
const DISCOVERY_INPUT = [
	{ type: "control_request", request_id: REQUEST_ID, request: { subtype: "initialize" } },
	{
		type: "user",
		message: { role: "user", content: [{ type: "text", text: "model-catalog-probe" }] },
		shouldQuery: false,
	},
]
	.map((frame) => `${JSON.stringify(frame)}\n`)
	.join("");

/** A line of Claude Code's output, as far as the answer needs it. */
type ControlResponseLine = {
	readonly type?: unknown;
	readonly response?: {
		readonly request_id?: unknown;
		readonly subtype?: unknown;
		readonly response?: { readonly models?: unknown };
	};
};

/** The usable rows of an output `line`, when it is the answer to the request. */
function catalogRowsOfLine(line: string): ClaudeCatalogRow[] | undefined {
	let event: ControlResponseLine | null;
	try {
		// Claude Code's output: each field used is checked below.
		event = JSON.parse(line) as ControlResponseLine | null;
	} catch {
		// A launcher's own words.
		return undefined;
	}
	const answer = event?.type === "control_response" ? event.response : undefined;
	if (answer?.request_id !== REQUEST_ID || answer.subtype !== "success") return undefined;
	const rows = answer.response?.models;
	if (!Array.isArray(rows)) return undefined;
	return rows.flatMap((row) => claudeCatalogRowOf(row) ?? []);
}

/** The rows of the model catalog of the account Claude Code is logged in with. Rejects when it has none to give. */
export async function discoverClaudeCatalog(
	envInput: ClaudeEnvironment,
	signal?: AbortSignal,
	timeoutMs = DISCOVERY_TIMEOUT_MS,
): Promise<ClaudeCatalogRow[]> {
	signal?.throwIfAborted();
	const env = claudeDiscoveryEnvironment(envInput);
	const command = await findClaudeCommand(env);
	if (command === undefined) throw new Error(CLAUDE_INSTALL_HINT);

	const child = spawnCliProcess(command, DISCOVERY_ARGS, {
		env,
		powershellExecutable: claudePowerShell(env),
		stdio: ["pipe", "pipe", "pipe"],
	});
	const deadline = AbortSignal.timeout(timeoutMs);
	const stopped = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
	const kill = () => killCliProcessTree(child);
	stopped.addEventListener("abort", kill, { once: true });
	// Rejects when the process couldn't start; handled below, after its output.
	const exited = once(child, "exit") as Promise<[code: number | null]>;
	exited.catch(() => {});
	// What it started ends with it, and can't hold its output open.
	child.once("exit", () => killCliProcessTree(child, { afterExit: true }));
	let stderr = "";
	child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
		stderr = appendForRedaction(stderr, chunk);
	});
	// A process that ended early closes its input; its exit says why.
	child.stdin?.on("error", () => {});
	child.stdin?.end(DISCOVERY_INPUT);

	try {
		let rows: ClaudeCatalogRow[] | undefined;
		// `stdio` pipes stdout.
		for await (const line of createInterface({ input: child.stdout!, crlfDelay: Number.POSITIVE_INFINITY })) {
			rows = catalogRowsOfLine(line) ?? rows;
		}
		const [code] = await exited;
		signal?.throwIfAborted();
		if (deadline.aborted) throw new Error("Claude Code model discovery timed out");
		if (code !== 0) {
			const said = redactedEnd(stderr.trim(), QUOTED_STDERR_CHARS);
			throw new Error(`Claude Code model discovery failed${said === "" ? "" : `: ${said}`}`);
		}
		if (rows === undefined || rows.length === 0) throw new Error("Claude Code returned no selectable models");
		return rows;
	} finally {
		stopped.removeEventListener("abort", kill);
		kill();
	}
}
