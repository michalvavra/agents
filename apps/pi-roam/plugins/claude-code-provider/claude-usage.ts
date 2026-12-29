// Claude's subscription usage: the plan limits Anthropic's usage endpoint reports for Claude Code's own sign-in (what
// `/usage` in Claude Code shows). The OAuth token is read from Claude Code's own credential store, used for that one
// request, and never stored, logged or sent anywhere else.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { SubscriptionReading, UsageWindow } from "../usage/contract.ts";
import { getClaudeCodeStatus } from "./claude-code/claude-code-cli.ts";
import { planName } from "./claude-code-catalog.server.ts";

const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const CREDENTIALS_ITEM = "Claude Code-credentials";

type Credentials = { readonly accessToken?: unknown; readonly expiresAt?: unknown };
type Limit = {
	readonly kind?: unknown;
	readonly group?: unknown;
	readonly percent?: unknown;
	readonly percent_precise?: unknown;
	readonly resets_at?: unknown;
	readonly scope?: { readonly model?: { readonly display_name?: unknown } } | null;
};
type UsageBody = {
	readonly limits?: unknown;
	readonly five_hour?: { readonly utilization?: unknown; readonly resets_at?: unknown } | null;
	readonly seven_day?: { readonly utilization?: unknown; readonly resets_at?: unknown } | null;
	readonly seven_day_sonnet?: { readonly utilization?: unknown; readonly resets_at?: unknown } | null;
	readonly seven_day_opus?: { readonly utilization?: unknown; readonly resets_at?: unknown } | null;
};

/** Claude Code's OAuth credential: `~/.claude/.credentials.json` (or `CLAUDE_CONFIG_DIR`), else the macOS keychain. */
async function claudeCredentials(
	env: Record<string, string | undefined>,
	signal?: AbortSignal,
): Promise<Credentials | undefined> {
	const dir = env.PI_CLAUDE_CODE_CONFIG_DIR || env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
	const fromFile = await readFile(join(dir, ".credentials.json"), "utf8").catch(() => undefined);
	const text = fromFile ?? (process.platform === "darwin" ? await fromKeychain(signal) : undefined);
	if (text === undefined) return undefined;
	try {
		const parsed = JSON.parse(text) as { claudeAiOauth?: Credentials };
		return parsed.claudeAiOauth;
	} catch {
		return undefined;
	}
}

function fromKeychain(signal?: AbortSignal): Promise<string | undefined> {
	return new Promise((resolve) => {
		execFile(
			"security",
			["find-generic-password", "-s", CREDENTIALS_ITEM, "-w"],
			{ timeout: 10_000, signal },
			(error, stdout) => resolve(error ? undefined : stdout),
		);
	});
}

function windowLength(kind: string, group: string, windowMs: number | undefined): number | undefined {
	if (windowMs !== undefined) return windowMs;
	if (/session|five_hour|5h/.test(kind) || group === "session" || group === "five_hour") return FIVE_HOURS_MS;
	if (/weekly|seven_day|7d/.test(kind) || group === "weekly") return WEEK_MS;
	return undefined;
}

function periodOf(ms: number | undefined, fallback: string): string {
	if (ms === FIVE_HOURS_MS) return "5h";
	if (ms === WEEK_MS) return "7d";
	if (ms !== undefined) return `${Math.round(ms / 86_400_000)}d`;
	return fallback;
}

/** Reads the usage endpoint's answer into the windows the overview shows. */
export function parseClaudeUsage(body: UsageBody): UsageWindow[] {
	const windows: UsageWindow[] = [];
	const limits = Array.isArray(body.limits) ? (body.limits as Limit[]) : [];
	for (const [index, limit] of limits.entries()) {
		const used = typeof limit.percent_precise === "number" ? limit.percent_precise : limit.percent;
		if (typeof used !== "number" || !Number.isFinite(used)) continue;
		const kind = typeof limit.kind === "string" ? limit.kind : "limit";
		const group = typeof limit.group === "string" ? limit.group : "";
		const scoped = limit.scope?.model?.display_name;
		const name = typeof scoped === "string" && scoped !== "" ? scoped : "Claude";
		const windowMs = windowLength(kind, group, undefined);
		const resets = typeof limit.resets_at === "string" ? Date.parse(limit.resets_at) : Number.NaN;
		windows.push({
			id: `${kind}:${name}:${index}`,
			name,
			period: periodOf(windowMs, group === "weekly" ? "7d" : "limit"),
			usedPercent: Math.min(100, Math.max(0, used)),
			...(Number.isFinite(resets) ? { resetsAt: resets as EpochMs } : {}),
			...(windowMs === undefined ? {} : { windowMs }),
		});
	}
	if (windows.length > 0) return windows;
	const named: Array<[string, string, number, { utilization?: unknown; resets_at?: unknown } | null | undefined]> = [
		["5h:claude", "Claude", FIVE_HOURS_MS, body.five_hour],
		["7d:claude", "Claude", WEEK_MS, body.seven_day],
		["7d:sonnet", "Sonnet", WEEK_MS, body.seven_day_sonnet],
		["7d:opus", "Opus", WEEK_MS, body.seven_day_opus],
	];
	for (const [id, name, windowMs, limit] of named) {
		if (typeof limit?.utilization !== "number" || !Number.isFinite(limit.utilization)) continue;
		const resets = typeof limit.resets_at === "string" ? Date.parse(limit.resets_at) : Number.NaN;
		windows.push({
			id,
			name,
			period: periodOf(windowMs, "7d"),
			usedPercent: Math.min(100, Math.max(0, limit.utilization)),
			...(Number.isFinite(resets) ? { resetsAt: resets as EpochMs } : {}),
			windowMs,
		});
	}
	return windows;
}

/** Claude's usage for the account Claude Code is logged in with. */
export async function readClaudeUsage(
	env: Record<string, string | undefined> = process.env,
	signal?: AbortSignal,
): Promise<SubscriptionReading> {
	const status = await getClaudeCodeStatus(env, signal);
	if (!status.available) throw new Error("The Claude Code CLI (claude) was not found.");
	if (!status.loggedIn) throw new Error("Claude Code is not signed in. Run `claude auth login`.");
	const credentials = await claudeCredentials(env, signal);
	if (typeof credentials?.accessToken !== "string") {
		throw new Error("Claude Code's sign-in could not be read on this machine.");
	}
	if (typeof credentials.expiresAt === "number" && credentials.expiresAt <= Date.now()) {
		throw new Error("Claude Code's sign-in has expired. Run `claude auth login`.");
	}
	const response = await fetch(USAGE_URL, {
		headers: {
			authorization: `Bearer ${credentials.accessToken}`,
			"anthropic-beta": "oauth-2025-04-20",
			accept: "application/json",
		},
		redirect: "error",
		signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal === undefined ? [] : [signal])]),
	});
	if (!response.ok) throw new Error(`Anthropic's usage endpoint answered ${response.status}.`);
	const windows = parseClaudeUsage((await response.json()) as UsageBody);
	return {
		plan: planName(status.planTier ?? status.plan),
		account: status.account,
		windows,
	};
}
