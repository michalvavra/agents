// Asking the installed Claude Code for the models its account may use: its `initialize` control request answers its own
// model picker's rows. No conversation and no generation request is sent.

import { once } from "node:events";
import { createInterface } from "node:readline";
import { killCliProcessTree, spawnCliProcess } from "../../shared/cli-process.ts";
import { appendForRedaction, redactedEnd } from "../../shared/secret-redaction.ts";
import { CLAUDE_INSTALL_HINT, claudePowerShell, findClaudeCommand } from "./claude-cli.ts";
import { type ClaudeEnvironment, claudeDiscoveryEnvironment } from "./claude-environment.ts";
import { type ClaudeCatalogRow, claudeCatalogRowOf } from "./claude-models.ts";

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
