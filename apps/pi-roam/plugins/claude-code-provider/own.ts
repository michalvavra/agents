// Names and environment keys shared by the plugin's own facets and its copied Claude Code transport.

/** The pi-ai provider id used by Claude Code model definitions and the worker transport. */
export const CLAUDE_CODE_PROVIDER_ID = "claude-code";

/** The custom pi-ai API id implemented by the Claude Code stream-json transport. */
export const CLAUDE_CODE_API_ID = "claude-code-stream-json";

/** The provider's explicit name in Settings and the model picker. */
export const CLAUDE_CODE_PROVIDER_NAME = "Claude Code";

/** The optional Claude Code CLI settings passed from the server to each session worker. */
export const CLAUDE_CODE_ENV_NAMES = [
	"PI_CLAUDE_CODE_COMMAND",
	"PI_CLAUDE_CODE_CONFIG_DIR",
	"CLAUDE_CONFIG_DIR",
	"PI_CLAUDE_CODE_POWERSHELL",
] as const;
