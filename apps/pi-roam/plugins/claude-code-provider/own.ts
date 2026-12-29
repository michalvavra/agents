// Names the plugin's own facets share: the provider's ids and the environment variables that choose a Claude Code
// installation. Never part of the plugin's API.

/** The pi-ai provider id of Claude Code's models. Stored in sessions: it never changes. */
export const CLAUDE_CODE_PROVIDER_ID = "claude-code";

/** The pi-ai API id of the stream-json transport. Stored in sessions: it never changes. */
export const CLAUDE_CODE_API_ID = "claude-code-stream-json";

/** The provider's name in Settings and the model picker. */
export const CLAUDE_CODE_PROVIDER_NAME = "Claude Code";

/** The address of Claude Code's models: a process, not a server. */
export const CLAUDE_CODE_BASE_URL = "process://claude-code";

/** The Claude Code command: a name on `PATH` or a path; `claude` by default. */
export const CLAUDE_COMMAND_ENV = "PI_CLAUDE_CODE_COMMAND";

/** The configuration folder, handed to Claude Code as `CLAUDE_CONFIG_DIR`. */
export const CLAUDE_CONFIG_DIR_ENV = "PI_CLAUDE_CODE_CONFIG_DIR";

/** The PowerShell that runs a `.ps1` command on Windows. */
export const CLAUDE_POWERSHELL_ENV = "PI_CLAUDE_CODE_POWERSHELL";

/** The variables the server hands each session's worker, so both use the same installation. None is a credential. */
export const CLAUDE_WORKER_ENV_NAMES = [
	CLAUDE_COMMAND_ENV,
	CLAUDE_CONFIG_DIR_ENV,
	"CLAUDE_CONFIG_DIR",
	CLAUDE_POWERSHELL_ENV,
] as const;
