// Claude Code's own OAuth credential, read from where Claude Code keeps it, for the usage request alone
// (`claude-usage.ts`). It is never stored, logged or handed on, and model requests never use it.

import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { runCliCommand } from "../../shared/cli-process.ts";
import { type ClaudeEnvironment, claudeCommandEnvironment } from "./claude-environment.ts";

/** The macOS keychain item of the default configuration folder's account. */
const KEYCHAIN_ITEM = "Claude Code-credentials";

const KEYCHAIN_TIMEOUT_MS = 10_000;

/** What of the credential the usage request needs. */
export type ClaudeOAuthCredential = {
	readonly accessToken: string;
	/** Epoch milliseconds. */
	readonly expiresAt?: number;
};

/** Reads the default account's keychain item; `undefined` without one. */
export type KeychainReader = (signal: AbortSignal | undefined) => Promise<string | undefined>;

/** The item from the macOS keychain; none on other systems. */
const readMacKeychain: KeychainReader = async (signal) => {
	if (process.platform !== "darwin") return undefined;
	const { code, stdout } = await runCliCommand("security", ["find-generic-password", "-s", KEYCHAIN_ITEM, "-w"], {
		timeoutMs: KEYCHAIN_TIMEOUT_MS,
		signal,
	});
	return code === 0 ? stdout : undefined;
};

/** The OAuth credential in the text Claude Code stores. */
function parseClaudeCredential(text: string): ClaudeOAuthCredential | undefined {
	let stored: { readonly claudeAiOauth?: { readonly accessToken?: unknown; readonly expiresAt?: unknown } } | null;
	try {
		// Claude Code's file: both fields are checked below.
		stored = JSON.parse(text) as typeof stored;
	} catch {
		// Not quoted anywhere: the text may hold a token.
		return undefined;
	}
	const { accessToken, expiresAt } = stored?.claudeAiOauth ?? {};
	if (typeof accessToken !== "string") return undefined;
	return { accessToken, ...(typeof expiresAt === "number" ? { expiresAt } : {}) };
}

/**
 * The credential of the account `env`'s Claude Code uses: its configuration folder's file, else the macOS keychain.
 * The keychain item belongs to the default folder's account. With a folder of its own (`CLAUDE_CONFIG_DIR`) and no file
 * there, the answer is none, rather than another account's usage.
 */
export async function readClaudeCredential(
	env: ClaudeEnvironment,
	signal?: AbortSignal,
	readKeychain: KeychainReader = readMacKeychain,
): Promise<ClaudeOAuthCredential | undefined> {
	const configDir = claudeCommandEnvironment(env).CLAUDE_CONFIG_DIR || undefined;
	const file = join(configDir ?? join(homedir(), ".claude"), ".credentials.json");
	const stored = await readFile(file, "utf8").catch(() => undefined);
	const text = stored ?? (configDir === undefined ? await readKeychain(signal) : undefined);
	return text === undefined ? undefined : parseClaudeCredential(text);
}
