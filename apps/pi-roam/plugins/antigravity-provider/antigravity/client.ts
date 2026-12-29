import { type ChildProcess, spawn } from "node:child_process";
import { type AcpPromptUsage, extractPromptUsage, type MappedUpdate, mapUpdate } from "./events.ts";
import { JsonRpcSession } from "./jsonrpc.ts";
import { killProcessTree, spawnDetached } from "./process-tree.ts";
import type { PromptBlock } from "./prompt-text.ts";
import { redactText } from "./redact.ts";

const STDERR_TAIL_CAP = 8_192;
const INIT_TIMEOUT_MS = 20_000;
const SESSION_OP_TIMEOUT_MS = 20_000;
const CANCEL_KILL_GRACE_MS = 2_500;

export interface AcpPermissionOption {
	optionId: string;
	kind?: string;
	name?: string;
}

export interface AcpConfigOption {
	id: string;
	currentValue?: string;
	options?: Array<{ value: string; name?: string; description?: string }>;
}

export interface AcpNewSessionResult {
	sessionId: string;
	configOptions: AcpConfigOption[];
	/** The account's plan, which agy names in its own extension. */
	plan?: string;
}

/** How the core spawns a provider's CLI: command, arguments and the complete environment. */
export interface AcpSpawnSpec {
	readonly command: string;
	readonly args: readonly string[];
	readonly env: NodeJS.ProcessEnv;
}

export interface AcpClientInfo {
	readonly name: string;
	readonly version: string;
}

export interface AcpClientOptions {
	spawn: AcpSpawnSpec;
	cwd: string;
	clientInfo: AcpClientInfo;
	/** Optional permission handler for session/request_permission. Default fail-closes. */
	onPermission?: (
		params: unknown,
	) => Promise<{ outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" } }>;
	onPermissionDenied?: (detail: string) => void;
	onUpdate?: (sessionId: string | null, update: MappedUpdate) => void;
}

export interface AcpPromptResult {
	stopReason: string;
	usage?: AcpPromptUsage;
}

type PermissionOutcome = { outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" } };

function rejectPermissionOutcome(params: unknown): PermissionOutcome {
	if (typeof params !== "object" || params === null) return { outcome: { outcome: "cancelled" } };
	const options = (params as { options?: unknown }).options;
	if (!Array.isArray(options)) return { outcome: { outcome: "cancelled" } };
	const isValid = (opt: unknown): opt is AcpPermissionOption =>
		typeof opt === "object" &&
		opt !== null &&
		typeof (opt as { optionId?: unknown }).optionId === "string" &&
		typeof (opt as { kind?: unknown }).kind === "string";
	const rejectOnce = options.find((opt) => isValid(opt) && opt.kind === "reject_once") as
		| AcpPermissionOption
		| undefined;
	const rejectAlways = options.find((opt) => isValid(opt) && opt.kind === "reject_always") as
		| AcpPermissionOption
		| undefined;
	const anyReject = options.find((opt) => isValid(opt) && opt.kind?.startsWith("reject")) as
		| AcpPermissionOption
		| undefined;
	const picked = rejectOnce ?? rejectAlways ?? anyReject;
	return picked
		? { outcome: { outcome: "selected", optionId: picked.optionId } }
		: { outcome: { outcome: "cancelled" } };
}

/** Reads an ACP `configOptions` list (its selects, with their current values and choices). */
export function parseConfigOptions(raw: unknown): AcpConfigOption[] {
	if (!Array.isArray(raw)) return [];
	const out: AcpConfigOption[] = [];
	for (const entry of raw) {
		if (typeof entry !== "object" || entry === null) continue;
		const id = (entry as { id?: unknown }).id;
		if (typeof id !== "string" || !id) continue;
		const currentValue = (entry as { currentValue?: unknown }).currentValue;
		const options = (entry as { options?: unknown }).options;
		out.push({
			id,
			currentValue: typeof currentValue === "string" ? currentValue : undefined,
			options: Array.isArray(options)
				? options
						.filter(
							(o): o is { value: string; name?: unknown; description?: unknown } =>
								typeof o === "object" && o !== null && typeof (o as { value?: unknown }).value === "string",
						)
						.map((o) => ({
							value: o.value,
							...(typeof o.name === "string" ? { name: o.name } : {}),
							...(typeof o.description === "string" ? { description: o.description } : {}),
						}))
				: undefined,
		});
	}
	return out;
}

export class AcpClient {
	#child: ChildProcess;
	#rpc: JsonRpcSession;
	#opts: AcpClientOptions;
	#stderrTail = "";
	#closed = false;
	#exited = false;
	#cancelTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(opts: AcpClientOptions) {
		this.#opts = opts;
		this.#child = spawn(opts.spawn.command, [...opts.spawn.args], {
			cwd: opts.cwd,
			stdio: ["pipe", "pipe", "pipe"],
			env: opts.spawn.env,
			detached: spawnDetached,
			windowsHide: true,
		});

		this.#rpc = new JsonRpcSession({
			send: (frame) => {
				if (this.#closed || this.#exited || !this.#child.stdin?.writable) return;
				this.#child.stdin.write(`${frame}\n`);
			},
			onNotification: (method, params) => {
				if (method !== "session/update") return;
				if (typeof params !== "object" || params === null) return;
				const p = params as { sessionId?: unknown; update?: unknown };
				const sessionId = typeof p.sessionId === "string" ? p.sessionId : null;
				const mapped = mapUpdate(p.update);
				if (mapped) this.#opts.onUpdate?.(sessionId, mapped);
			},
			onRequest: async (method, params) => {
				if (method === "session/request_permission") {
					if (this.#opts.onPermission) return this.#opts.onPermission(params);
					this.#opts.onPermissionDenied?.("Permission request denied.");
					return rejectPermissionOutcome(params);
				}
				throw new Error(`Unsupported ACP client request: ${method}`);
			},
			onOverflow: () => {
				killProcessTree(this.#child, "SIGKILL");
			},
		});

		// Prevent EPIPE on stdin write after unexpected child exit from crashing the worker.
		this.#child.stdin?.on("error", (err) => {
			this.#exited = true;
			this.#rpc.abortAll(new Error(`ACP stdin error: ${redactText(err.message)}`));
		});
		this.#child.stdout?.setEncoding("utf8");
		this.#child.stdout?.on("data", (chunk: string) => {
			this.#rpc.feed(chunk);
		});
		this.#child.stderr?.setEncoding("utf8");
		this.#child.stderr?.on("data", (chunk: string) => {
			this.#stderrTail = (this.#stderrTail + chunk).slice(-STDERR_TAIL_CAP);
		});
		this.#child.on("error", (err) => {
			this.#exited = true;
			this.#clearCancelTimer();
			this.#rpc.abortAll(new Error(`ACP error: ${redactText(err.message)}`));
		});
		this.#child.on("close", (code, signal) => {
			this.#exited = true;
			this.#clearCancelTimer();
			const tail = redactText(this.#stderrTail.trim());
			const suffix = tail ? `: ${tail.slice(-300)}` : "";
			this.#rpc.abortAll(new Error(`ACP exited (code=${code ?? "null"}, signal=${signal ?? "null"})${suffix}`));
		});
	}

	#clearCancelTimer(): void {
		if (!this.#cancelTimer) return;
		clearTimeout(this.#cancelTimer);
		this.#cancelTimer = undefined;
	}

	async initialize(): Promise<void> {
		await this.#rpc.request(
			"initialize",
			{
				protocolVersion: 1,
				clientCapabilities: {
					fs: { readTextFile: false, writeTextFile: false },
					terminal: false,
				},
				clientInfo: this.#opts.clientInfo,
			},
			INIT_TIMEOUT_MS,
		);
	}

	/** Opens a session. Pi Roam's MCP server is in agy's own config (agy-home.ts), which can say more about it. */
	async newSession(cwd: string): Promise<AcpNewSessionResult> {
		const result = await this.#rpc.request<{
			sessionId?: unknown;
			configOptions?: unknown;
			_meta?: { antigravity?: { tier?: { name?: unknown } } };
		}>("session/new", { cwd, mcpServers: [] }, SESSION_OP_TIMEOUT_MS);
		if (typeof result?.sessionId !== "string" || !result.sessionId) {
			throw new Error("ACP session/new returned no sessionId");
		}
		const plan = result._meta?.antigravity?.tier?.name;
		return {
			sessionId: result.sessionId,
			configOptions: parseConfigOptions(result.configOptions),
			plan: typeof plan === "string" ? plan : undefined,
		};
	}

	/** Sets a select config option; answers the session's config options after the change when the adapter lists them. */
	async setConfigOption(sessionId: string, configId: string, value: string): Promise<AcpConfigOption[] | undefined> {
		const result = await this.#rpc.request<{ configOptions?: unknown }>(
			"session/set_config_option",
			{ sessionId, configId, value },
			SESSION_OP_TIMEOUT_MS,
		);
		return Array.isArray(result?.configOptions) ? parseConfigOptions(result.configOptions) : undefined;
	}

	async prompt(sessionId: string, prompt: readonly PromptBlock[]): Promise<AcpPromptResult> {
		try {
			const result = await this.#rpc.request<{ stopReason?: unknown; usage?: unknown }>(
				"session/prompt",
				{ sessionId, prompt },
				0,
			);
			return {
				stopReason: typeof result?.stopReason === "string" ? result.stopReason : "end_turn",
				usage: extractPromptUsage(result),
			};
		} finally {
			this.#clearCancelTimer();
		}
	}

	cancel(sessionId: string): void {
		this.#rpc.notify("session/cancel", { sessionId });
		if (this.#cancelTimer || this.#closed || this.#exited) return;
		this.#cancelTimer = setTimeout(() => {
			if (!this.#exited) killProcessTree(this.#child, "SIGTERM");
		}, CANCEL_KILL_GRACE_MS);
	}

	async closeSession(sessionId: string): Promise<void> {
		if (this.#closed || this.#exited) return;
		try {
			await this.#rpc.request("session/close", { sessionId }, 5_000);
		} catch {
			// Optional in ACP; ignore method-not-found and teardown errors.
		}
	}

	async close(): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		this.#clearCancelTimer();
		this.#rpc.abortAll(new Error("ACP client closed"));
		if (!this.#exited) killProcessTree(this.#child, "SIGTERM");
		await new Promise<void>((resolve) => {
			if (this.#exited) {
				resolve();
				return;
			}
			const timer = setTimeout(() => {
				if (!this.#exited) killProcessTree(this.#child, "SIGKILL");
				resolve();
			}, 2_000);
			this.#child.once("close", () => {
				clearTimeout(timer);
				resolve();
			});
		});
	}
}
