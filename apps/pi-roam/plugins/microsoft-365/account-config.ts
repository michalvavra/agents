// The accounts people sign in to: who they are, from `~/.pi/microsoft-365/config.json` (no secret in it), and whether
// each is signed in, from the sign-ins Pi keeps (`sign-in-store.ts`).

import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Accounts } from "./contract.ts";
import { isEmailAddress, normalizeEmailAddress } from "./email-address.ts";
import type { SignInStore } from "./sign-in-store.ts";

const DEFAULT_SCOPES = ["offline_access", "User.Read", "Mail.ReadWrite", "Mail.Send", "Calendars.ReadWrite"];
const DEFAULT_REDIRECT_URI = "http://localhost:53134/callback";

/** An account as the config gives it: what signing it in at Microsoft takes. */
export type ConfiguredAccount = {
	readonly email: string;
	readonly clientId: string;
	readonly tenant: string;
	readonly redirectUri: string;
	readonly scopes: readonly string[];
};

/** The config's accounts, and its problem in words (`""`: none). */
export type ConfiguredAccounts = { readonly accounts: readonly ConfiguredAccount[]; readonly problem: string };

/** The accounts of the config in `folder` (a test gives its own), with the sign-ins of `store`. */
export function createAccountConfig(store: SignInStore, folder = join(homedir(), ".pi", "microsoft-365")) {
	const configPath = join(folder, "config.json");

	// Read at each call: a person edits the file while Pi runs.
	const readAccounts = async (): Promise<ConfiguredAccounts> => {
		const text = await readFile(configPath, "utf8").catch(emptyWhenMissing);
		if (text.trim() === "") return { accounts: [], problem: "" };
		let parsed: unknown;
		try {
			parsed = JSON.parse(text);
		} catch {
			return { accounts: [], problem: `${configPath} is not valid JSON` };
		}
		const listed = isRecord(parsed) ? parsed.accounts : undefined;
		if (!Array.isArray(listed)) return { accounts: [], problem: `"accounts" in ${configPath} must be a list` };
		return { accounts: listed.filter(isRecord).flatMap(configuredAccount), problem: "" };
	};

	return {
		readAccounts,
		/** Every configured account and whether it is signed in. */
		async listAccounts(): Promise<Accounts> {
			const [{ accounts, problem }, signedIn] = await Promise.all([readAccounts(), store.emails()]);
			return {
				accounts: accounts.map(({ email }) => ({ email, signedIn: signedIn.includes(email) })),
				configPath,
				problem,
			};
		},
	};
}

/** The accounts of one config file (`createAccountConfig`). */
export type AccountConfig = ReturnType<typeof createAccountConfig>;

/** One entry of the config's list as an account, its gaps filled; none when it lacks an email or a client id. */
function configuredAccount(entry: Record<string, unknown>): ConfiguredAccount[] {
	const { email, client_id: clientId, tenant, redirect_uri: redirectUri, scopes } = entry;
	if (typeof email !== "string" || !isEmailAddress(email.trim()) || typeof clientId !== "string") return [];
	const asked = Array.isArray(scopes) ? scopes.filter((one) => typeof one === "string") : [];
	const all = asked.length === 0 ? DEFAULT_SCOPES : asked;
	return [
		{
			email: normalizeEmailAddress(email),
			clientId,
			tenant: typeof tenant === "string" ? tenant : "common",
			redirectUri: typeof redirectUri === "string" ? redirectUri : DEFAULT_REDIRECT_URI,
			// Without it Microsoft gives no refresh token, and the sign-in would end within the hour.
			scopes: all.includes("offline_access") ? all : ["offline_access", ...all],
		},
	];
}

function emptyWhenMissing(error: unknown): string {
	if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
	throw error;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
