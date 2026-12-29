// The accounts people sign in to: who they are, from `~/.pi/microsoft-365/config.json` (no secret in it), and whether
// each is signed in, from the sign-ins Pi keeps (`sign-in-store.ts`).
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Accounts } from "./contract.ts";
import type { SignInStore } from "./sign-in-store.ts";

const DEFAULT_SCOPES = ["offline_access", "User.Read", "Mail.ReadWrite", "Mail.Send", "Calendars.ReadWrite"];
const DEFAULT_REDIRECT_URI = "http://localhost:53134/callback";
const EMAIL = /^[^@\s/\\]+@[^@\s/\\]+$/;

export type OAuthConfig = {
	readonly email: string;
	readonly clientId: string;
	readonly tenant: string;
	readonly redirectUri: string;
	readonly scopes: readonly string[];
};

/** The accounts of `base`'s config (a test gives its own folder), with the sign-ins of `store`. */
export function accountList(store: SignInStore, base = join(homedir(), ".pi", "microsoft-365")) {
	const configPath = join(base, "config.json");

	const readConfig = async (): Promise<{ accounts: OAuthConfig[]; problem: string }> => {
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
		const accounts = listed.filter(isRecord).flatMap((entry): OAuthConfig[] => {
			const { email, client_id: clientId, tenant, redirect_uri: redirectUri, scopes } = entry;
			if (typeof email !== "string" || !EMAIL.test(email.trim()) || typeof clientId !== "string") return [];
			const asked = Array.isArray(scopes) ? scopes.filter((one) => typeof one === "string") : [];
			const all = asked.length === 0 ? DEFAULT_SCOPES : asked;
			return [
				{
					email: normalizeEmail(email),
					clientId,
					tenant: typeof tenant === "string" ? tenant : "common",
					redirectUri: typeof redirectUri === "string" ? redirectUri : DEFAULT_REDIRECT_URI,
					scopes: all.includes("offline_access") ? all : ["offline_access", ...all],
				},
			];
		});
		return { accounts, problem: "" };
	};

	return {
		readConfig,
		async list(): Promise<Accounts> {
			const [{ accounts, problem }, signedIn] = await Promise.all([readConfig(), store.emails()]);
			return {
				accounts: accounts.map(({ email }) => ({ email, signedIn: signedIn.includes(email) })),
				configPath,
				problem,
			};
		},
	};
}

export type AccountList = ReturnType<typeof accountList>;

export function normalizeEmail(email: string): string {
	const normalized = email.trim().toLowerCase();
	if (!EMAIL.test(normalized)) throw new Error(`Invalid email address: ${email}`);
	return normalized;
}

function emptyWhenMissing(error: unknown): string {
	if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
	throw error;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
