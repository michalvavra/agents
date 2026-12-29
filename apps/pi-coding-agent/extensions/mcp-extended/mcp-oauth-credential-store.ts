/**
 * pi's MCP OAuth credentials (`<agent-dir>/mcp-auth.json`), shared with pi's own MCP connections: the
 * same keys, file lock, and refresh lock files, so a token refresh here and one in pi never spend a
 * rotating refresh token twice. This never starts a sign-in; users sign in with `/mcp`.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { mcpNamespace } from "@earendil-works/pi-mcp";
import { McpRefreshLockBusyError, type McpOAuthServerStore, type McpOAuthState } from "@earendil-works/pi-mcp/oauth";
import lockfile from "proper-lockfile";

import { isPiClientMetadataCallback, isRecord, stripBom } from "./mcp-server-config.ts";

// Same values as pi's McpOAuthCredentialStore, so both processes agree on stale locks.
const REFRESH_LOCK_STALE_MS = 20_000;
const REFRESH_LOCK_WAIT_MS = 25_000;
const REFRESH_LOCK_RETRY_MS = 100;
const AUTH_FILE_LOCK_STALE_MS = 30_000;

/**
 * Takes a proper-lockfile lock, retrying every `retryMs` for up to `waitMs` unless `signal` aborts.
 * A lost lock never throws from a timer (the default would crash pi); `isCompromised()` reports it.
 */
export async function acquireMcpFileLock(
	path: string,
	options: { stale: number; waitMs: number; retryMs: number; realpath: boolean; signal?: AbortSignal },
): Promise<{ release: () => Promise<void>; isCompromised: () => boolean }> {
	let compromised = false;
	let epermRetries = 0;
	const deadline = Date.now() + options.waitMs;
	for (;;) {
		options.signal?.throwIfAborted();
		try {
			const release = await lockfile.lock(path, {
				stale: options.stale,
				realpath: options.realpath,
				retries: 0,
				onCompromised: () => {
					compromised = true;
				},
			});
			return { release: () => release().catch(() => undefined), isCompromised: () => compromised };
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			// Like pi: EPERM is a transient Windows lock error, retried a few times only there.
			const retryable =
				code === "ELOCKED" || (code === "EPERM" && process.platform === "win32" && ++epermRetries <= 5);
			if (!retryable || Date.now() >= deadline) throw error;
			await sleep(options.retryMs, undefined, { signal: options.signal });
		}
	}
}

/** Runs `update` on mcp-auth.json under pi's file lock and writes back `next` when it returns one. */
async function updateMcpAuthFile<T>(
	authPath: string,
	update: (states: Record<string, McpOAuthState>) => { result: T; next?: Record<string, McpOAuthState> },
): Promise<T> {
	mkdirSync(dirname(authPath), { recursive: true, mode: 0o700 });
	try {
		writeFileSync(authPath, "{}", { encoding: "utf8", mode: 0o600, flag: "wx" });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
	}
	const lock = await acquireMcpFileLock(authPath, {
		stale: AUTH_FILE_LOCK_STALE_MS,
		waitMs: AUTH_FILE_LOCK_STALE_MS,
		retryMs: 20,
		realpath: true,
	});
	try {
		const content = stripBom(readFileSync(authPath, "utf8"));
		const parsed: unknown = content.trim() ? JSON.parse(content) : {};
		const { result, next } = update(isRecord(parsed) ? (parsed as Record<string, McpOAuthState>) : {});
		if (next) {
			if (lock.isCompromised()) throw new Error("MCP: lost the mcp-auth.json lock; not writing credentials");
			writeFileSync(authPath, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
		}
		return result;
	} finally {
		await lock.release();
	}
}

/**
 * The OAuth state store pi uses for one server: the same mcp-auth.json keys (including pi's legacy
 * URL-only key), the same file lock, and the same refresh lock files, so a token refresh here and one
 * in pi's own MCP connection never spend a rotating refresh token twice.
 */
export function createMcpOAuthCredentialStore(
	agentDir: string,
	serverName: string,
	serverUrl: string,
): McpOAuthServerStore {
	const authPath = join(agentDir, "mcp-auth.json");
	const legacyKey = String(new URL(serverUrl));
	const key = `${mcpNamespace(serverName)}|${legacyKey}`;
	return {
		load: () =>
			updateMcpAuthFile(authPath, (states) => {
				if (states[key] || !states[legacyKey]) return { result: states[key] };
				const { [legacyKey]: legacy, ...rest } = states;
				return { result: legacy, next: { ...rest, [key]: legacy } };
			}),
		save: (state) =>
			updateMcpAuthFile(authPath, (states) => ({ result: undefined, next: { ...states, [key]: state } })),
		withRefreshLock: async (fn) => {
			mkdirSync(agentDir, { recursive: true, mode: 0o700 });
			const hash = createHash("sha256").update(key).digest("hex").slice(0, 16);
			const lock = await acquireMcpFileLock(join(agentDir, `mcp-auth-refresh-${hash}`), {
				stale: REFRESH_LOCK_STALE_MS,
				waitMs: REFRESH_LOCK_WAIT_MS,
				retryMs: REFRESH_LOCK_RETRY_MS,
				realpath: false,
			}).catch((error: unknown) => {
				if ((error as NodeJS.ErrnoException).code === "ELOCKED") throw new McpRefreshLockBusyError();
				throw error;
			});
			try {
				return await fn();
			} finally {
				await lock.release();
			}
		},
	};
}

/** pi's Client ID Metadata Documents, so refreshes of tokens pi signed in with keep working. */
export const PI_CLIENT_METADATA_DOCUMENTS = {
	baseUrl: "https://pi.dev/oauth",
	listsRedirectUrl: isPiClientMetadataCallback,
};
