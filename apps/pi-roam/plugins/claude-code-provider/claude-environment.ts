// The environment a Claude Code process gets, and what is refused in it. Every request must run on the login Claude Code
// itself holds: an inherited API key is dropped, and any other override of the login or the backend is an error, so
// neither the account nor the billing changes silently. Loaded by the server and by session workers.

import { CLAUDE_CONFIG_DIR_ENV, CLAUDE_WORKER_ENV_NAMES } from "./own.ts";

/** Environment variables, as `process.env` holds them. */
export type ClaudeEnvironment = Readonly<Record<string, string | undefined>>;

/** Variables that name another login or address; any value conflicts. */
const CONFLICTING_VALUES = ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_FOUNDRY_API_KEY"];

/** Variables that switch Claude Code to another backend; "off" values are fine. */
const CONFLICTING_FLAGS = ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"];

/** What every stream-json process of the plugin runs with. */
const PROCESS_SETTINGS = {
	CLAUDE_CODE_ENTRYPOINT: "pi-agent",
	ENABLE_TOOL_SEARCH: "false",
	DISABLE_AUTOUPDATER: "1",
	DISABLE_FEEDBACK_COMMAND: "1",
	CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: "1",
	CLAUDE_CODE_DISABLE_FILE_MENTIONS: "1",
	// Claude Code would add these as reminders to user messages and tool results. The request rewrite strips whatever
	// else it adds there.
	CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
	CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
	CLAUDE_CODE_MAX_RETRIES: "0",
	DISABLE_AUTO_COMPACT: "1",
	DISABLE_COMPACT: "1",
	CLAUDE_CODE_TOTAL_TOKENS_REMINDER: "off",
	DISABLE_ERROR_REPORTING: "1",
};

/** Variable `name`, in any case on Windows, where a copy of `process.env` (`Path`) is no longer looked up that way. */
export function claudeEnvValue(env: ClaudeEnvironment, name: string): string | undefined {
	const direct = env[name];
	if (direct !== undefined || process.platform !== "win32") return direct;
	const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === name.toUpperCase());
	return key === undefined ? undefined : env[key];
}

/** Whether a flag's `value` is anything but unset or an explicit "off". */
export function claudeEnvFlagOn(value: string | undefined): boolean {
	const normalized = value?.trim().toLowerCase();
	return normalized !== undefined && !["", "0", "false", "no", "off"].includes(normalized);
}

/** `env` for any Claude Code command: without an API key, and with the plugin's configuration folder as Claude Code's. */
export function claudeCommandEnvironment(env: ClaudeEnvironment): Record<string, string> {
	const output: Record<string, string> = {};
	for (const [key, value] of Object.entries(env)) {
		// Windows reads a variable in any case, so every spelling goes.
		const name = process.platform === "win32" ? key.toUpperCase() : key;
		if (value !== undefined && name !== "ANTHROPIC_API_KEY") output[key] = value;
	}
	const configDir = claudeEnvValue(output, CLAUDE_CONFIG_DIR_ENV);
	if (configDir) output.CLAUDE_CONFIG_DIR = configDir;
	return output;
}

/** The environment of a stream-json process: this process's under `input`. Throws when it overrides login or backend. */
function claudeProcessEnvironment(input: ClaudeEnvironment | undefined): Record<string, string> {
	const env = claudeCommandEnvironment({ ...process.env, ...input });
	const conflicts = [
		...CONFLICTING_VALUES.filter((name) => claudeEnvValue(env, name)),
		...CONFLICTING_FLAGS.filter((name) => claudeEnvFlagOn(claudeEnvValue(env, name))),
	];
	if (conflicts.length > 0) {
		throw new Error(
			`Claude Code subscription provider refuses conflicting auth/backend overrides: ${conflicts.join(", ")}`,
		);
	}
	delete env.CLAUDE_CODE_EXTRA_BODY;
	return Object.assign(env, PROCESS_SETTINGS);
}

/** The environment of a process answering a conversation, capped at `maxTokens` of output; no nonessential traffic. */
export function claudeTurnEnvironment(
	input: ClaudeEnvironment | undefined,
	maxTokens: unknown,
): Record<string, string> {
	const env = claudeProcessEnvironment(input);
	env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
	env.DISABLE_TELEMETRY = "1";
	if (typeof maxTokens === "number") env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(maxTokens);
	return env;
}

/**
 * The environment of a process asked for the account's models. The traffic flags a turn sets would also turn off the
 * feature flags that unlock models, so discovery follows the person's own choices instead.
 */
export function claudeDiscoveryEnvironment(input: ClaudeEnvironment | undefined): Record<string, string> {
	return claudeProcessEnvironment(input);
}

/** What `authorize` hands a session's worker: the installation's variables, never a credential or anything else. */
export function claudeWorkerEnvironment(env: ClaudeEnvironment): Record<string, string> {
	const output: Record<string, string> = {};
	for (const name of CLAUDE_WORKER_ENV_NAMES) {
		const value = env[name];
		if (value !== undefined) output[name] = value;
	}
	return output;
}
