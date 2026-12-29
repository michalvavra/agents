/**
 * State that the MCP Extended features share for one extension runtime: the agent and cache
 * directories, the shutdown signal, in-flight work, the configured servers, and notifications.
 */

import { join } from "node:path";

import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";

import { listMcpServers, type McpServer } from "./mcp-server-config.ts";

const SHUTDOWN_WAIT_MS = 3_000;

/** Shared services for the skills and elicitation features of one extension runtime. */
export type McpExtendedRuntime = {
	agentDir: string;
	/** `<agent-dir>/cache/mcp-extended`. */
	cacheRoot: string;
	/** Aborted when the session shuts down or reloads. */
	shutdown: AbortSignal;
	/** Keeps `task` in the set that shutdown waits for. */
	track<T>(task: Promise<T>): Promise<T>;
	/** Lists the enabled MCP servers for `ctx`, reading project config from `cwd`. */
	listServers(ctx: ExtensionContext, cwd?: string): McpServer[];
	/** The API key of a `/login` provider, for servers with `auth.provider`. */
	providerToken(provider: string): Promise<string | undefined>;
	/** Notifies the user unless the runtime shut down or there is no UI. */
	notify(ctx: ExtensionContext, message: string, level?: "info" | "warning" | "error"): void;
	/** Aborts work and waits up to 3 seconds for it to finish. */
	stop(): Promise<void>;
};

/** Creates the shared runtime for one load of the extension. */
export function createMcpExtendedRuntime(pi: ExtensionAPI): McpExtendedRuntime {
	const agentDir = getAgentDir();
	const shutdown = new AbortController();
	const inFlight = new Set<Promise<unknown>>();
	let modelRegistry: ExtensionContext["modelRegistry"] | undefined;
	pi.on("session_start", (_event, ctx) => {
		modelRegistry = ctx.modelRegistry;
	});

	return {
		agentDir,
		cacheRoot: join(agentDir, "cache", "mcp-extended"),
		shutdown: shutdown.signal,
		track(task) {
			inFlight.add(task);
			const forget = () => void inFlight.delete(task);
			task.then(forget, forget);
			return task;
		},
		listServers(ctx, cwd = ctx.cwd) {
			return listMcpServers({
				agentDir,
				cwd,
				projectTrusted: ctx.isProjectTrusted(),
				registered: pi.getMcpServers(),
			});
		},
		providerToken: async (provider) => modelRegistry?.getApiKeyForProvider(provider),
		notify(ctx, message, level = "info") {
			if (shutdown.signal.aborted || !ctx.hasUI) return;
			ctx.ui.notify(message, level);
		},
		async stop() {
			shutdown.abort();
			let timer: NodeJS.Timeout | undefined;
			await Promise.race([
				Promise.allSettled([...inFlight]),
				new Promise((done) => {
					timer = setTimeout(done, SHUTDOWN_WAIT_MS);
				}),
			]);
			clearTimeout(timer);
		},
	};
}
