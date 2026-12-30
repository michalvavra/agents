// One `agy acp` process and the ACP calls the transport makes of it. It runs in a private home (agy-home.ts), leads a
// process group of its own, and is gone with everything it started once `close` answers.

import type { ChildProcess } from "node:child_process";
import { killCliProcessTree, spawnCliProcess } from "../../shared/cli-process.ts";
import { type AcpPromptUsage, type AcpUpdate, fieldsOf, readAcpUpdate, readPromptUsage } from "./acp-updates.ts";
import { type AgyEnvironment, agyEnvironment } from "./agy-cli.ts";
import type { AgyHome } from "./agy-home.ts";
import { type AcpPermissionAnswer, refuseAgyPermission } from "./agy-permissions.ts";
import { JsonRpcSession } from "./json-rpc.ts";
import { TRANSPORT_CLOSED } from "./own.ts";
import type { PromptBlock } from "./prompt-text.ts";
import { redactSecrets } from "./secret-redaction.ts";

/** Who agy is told it talks to. */
const CLIENT_INFO = { name: "pi-roam", version: "0.1.0" };

/** How much of the end of stderr is kept, to say why agy exited. */
const STDERR_TAIL_LENGTH = 8_192;
const EXIT_REASON_LENGTH = 300;
const REQUEST_TIMEOUT_MS = 20_000;
const CLOSE_SESSION_TIMEOUT_MS = 5_000;
/** How long a cancelled prompt may take to end before agy is ended instead. */
const CANCEL_GRACE_MS = 2_500;
/** How long agy may take to exit by itself, and then how long a kill may take to show. */
const EXIT_GRACE_MS = 2_000;
const KILLED_EXIT_MS = 1_000;

/** One select option of a session (the model, the thinking level) and the values it takes; none listed: any. */
export type AcpConfigOption = { readonly id: string; readonly values: readonly string[] };

/** A session agy opened. */
export type AcpNewSession = {
	readonly sessionId: string;
	readonly configOptions: readonly AcpConfigOption[];
	/** The account's plan, which agy names in its own extension. */
	readonly plan: string | undefined;
};

/** How a prompt ended. */
export type AcpPromptResult = { readonly stopReason: string; readonly usage: AcpPromptUsage | undefined };

/** What an `AcpClient` starts, and who hears of it. */
export type AcpClientOptions = {
	readonly command: string;
	readonly env: AgyEnvironment;
	readonly home: AgyHome;
	readonly onUpdate?: (update: AcpUpdate) => void;
	/** Answers a permission request; without it every one is refused. */
	readonly onPermission?: (params: unknown) => AcpPermissionAnswer;
};

/** Reads an ACP `configOptions` list. */
export function readConfigOptions(value: unknown): AcpConfigOption[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((entry) => {
		const { id, options } = fieldsOf(entry);
		if (typeof id !== "string" || id === "") return [];
		const values = (Array.isArray(options) ? options : []).map((option) => fieldsOf(option).value);
		return [{ id, values: values.filter((each) => typeof each === "string") }];
	});
}

/** One `agy acp` process, started by its construction. */
export class AcpClient {
	readonly #options: AcpClientOptions;
	readonly #child: ChildProcess;
	readonly #rpc: JsonRpcSession;
	/** Resolves once the process is gone and its pipes closed, or never started. */
	readonly #exit = Promise.withResolvers<void>();
	#exited = false;
	#stderrTail = "";
	#cancelTimer: NodeJS.Timeout | undefined;
	#closing: Promise<void> | undefined;

	constructor(options: AcpClientOptions) {
		this.#options = options;
		const { command, env, home } = options;
		const child = spawnCliProcess(command, ["acp", "--gemini-dir", home.data], {
			cwd: home.workspace,
			env: agyEnvironment(env),
			stdio: ["pipe", "pipe", "pipe"],
		});
		this.#child = child;
		// A helper agy left behind goes with it. Before `close`, which waits for the pipes such a helper may hold.
		child.once("exit", () => killCliProcessTree(child, { afterExit: true }));
		this.#rpc = new JsonRpcSession({
			send: (line) => {
				if (child.stdin?.writable) child.stdin.write(`${line}\n`);
			},
			onNotification: (method, params) => {
				const update = method === "session/update" ? readAcpUpdate(fieldsOf(params).update) : undefined;
				if (update !== undefined) options.onUpdate?.(update);
			},
			onRequest: (method, params) => {
				if (method !== "session/request_permission") throw new Error(`Unsupported ACP client request: ${method}`);
				return options.onPermission?.(params) ?? refuseAgyPermission(params).answer;
			},
			onOverflow: () => killCliProcessTree(child),
		});
		// Unhandled, a write to a process that just exited would end the worker.
		child.stdin?.on("error", (error) => this.#fail(`ACP stdin error: ${error.message}`));
		child.stdout?.setEncoding("utf8").on("data", (chunk: string) => this.#rpc.feed(chunk));
		child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
			this.#stderrTail = (this.#stderrTail + chunk).slice(-STDERR_TAIL_LENGTH);
		});
		child.on("error", (error) => {
			this.#fail(`ACP error: ${error.message}`);
			// A process that never started closes no pipes.
			if (child.pid === undefined) this.#exit.resolve();
		});
		child.on("close", (code, signal) => {
			const tail = redactSecrets(this.#stderrTail.trim()).slice(-EXIT_REASON_LENGTH);
			this.#fail(`ACP exited (code=${code}, signal=${signal})${tail === "" ? "" : `: ${tail}`}`);
			this.#exit.resolve();
		});
	}

	/** Whether it can still be asked something: false once the process failed, exited or was told to close. */
	get usable(): boolean {
		return !this.#exited && this.#closing === undefined;
	}

	async initialize(): Promise<void> {
		const clientCapabilities = { fs: { readTextFile: false, writeTextFile: false }, terminal: false };
		const params = { protocolVersion: 1, clientCapabilities, clientInfo: CLIENT_INFO };
		await this.#rpc.request("initialize", params, REQUEST_TIMEOUT_MS);
	}

	/** Opens a session. Pi Roam's MCP server is in agy's own config (agy-home.ts), which can say more about it. */
	async newSession(): Promise<AcpNewSession> {
		const params = { cwd: this.#options.home.workspace, mcpServers: [] };
		const result = fieldsOf(await this.#rpc.request("session/new", params, REQUEST_TIMEOUT_MS));
		const { sessionId, configOptions, _meta } = result;
		if (typeof sessionId !== "string" || sessionId === "") throw new Error("ACP session/new returned no sessionId");
		const { name } = fieldsOf(fieldsOf(fieldsOf(_meta).antigravity).tier);
		return {
			sessionId,
			configOptions: readConfigOptions(configOptions),
			plan: typeof name === "string" ? name : undefined,
		};
	}

	/** Sets a select option; answers the session's options after it, none when agy doesn't list them. */
	async setConfigOption(sessionId: string, configId: string, value: string): Promise<AcpConfigOption[]> {
		const params = { sessionId, configId, value };
		const result = await this.#rpc.request("session/set_config_option", params, REQUEST_TIMEOUT_MS);
		return readConfigOptions(fieldsOf(result).configOptions);
	}

	/** Sends a prompt and answers once agy ended its turn, however long that takes. */
	async prompt(sessionId: string, prompt: readonly PromptBlock[]): Promise<AcpPromptResult> {
		try {
			const { stopReason, usage } = fieldsOf(await this.#rpc.request("session/prompt", { sessionId, prompt }));
			return {
				stopReason: typeof stopReason === "string" ? stopReason : "end_turn",
				usage: readPromptUsage(usage),
			};
		} finally {
			clearTimeout(this.#cancelTimer);
			this.#cancelTimer = undefined;
		}
	}

	/** Asks agy to end the prompt under way, and ends agy when it doesn't. */
	cancel(sessionId: string): void {
		if (!this.usable) return;
		this.#rpc.notify("session/cancel", { sessionId });
		this.#cancelTimer ??= setTimeout(
			() => killCliProcessTree(this.#child, { signal: "SIGTERM", forceAfterMs: EXIT_GRACE_MS }),
			CANCEL_GRACE_MS,
		);
	}

	/** Closes a session agy is done with. Optional in ACP, so a refusal doesn't matter. */
	async closeSession(sessionId: string): Promise<void> {
		await this.#rpc.request("session/close", { sessionId }, CLOSE_SESSION_TIMEOUT_MS).catch(() => {});
	}

	/** Ends the process and answers once it is gone, by force if need be. Never rejects; a second call waits too. */
	close(): Promise<void> {
		this.#closing ??= this.#end();
		return this.#closing;
	}

	async #end(): Promise<void> {
		clearTimeout(this.#cancelTimer);
		this.#rpc.close(new Error(TRANSPORT_CLOSED));
		killCliProcessTree(this.#child, { signal: "SIGTERM", forceAfterMs: EXIT_GRACE_MS });
		// A program agy started may have left the group and hold the pipes open: that must not hold up the caller.
		const limit = Promise.withResolvers<void>();
		const timer = setTimeout(limit.resolve, EXIT_GRACE_MS + KILLED_EXIT_MS);
		await Promise.race([this.#exit.promise, limit.promise]);
		clearTimeout(timer);
	}

	/** The process is of no more use: whatever waits for it fails with `reason`. */
	#fail(reason: string): void {
		this.#exited = true;
		clearTimeout(this.#cancelTimer);
		this.#rpc.close(new Error(redactSecrets(reason)));
	}
}
