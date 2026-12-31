// Claude's subscription usage for the usage plugin: the plan limits Anthropic's usage endpoint reports for Claude
// Code's own sign-in, what `/usage` shows in Claude Code.
//
// For that request alone it reads Claude Code's own OAuth credential from where Claude Code keeps it. The token goes to
// that endpoint only. It is never stored, logged or handed on, and model requests never use it.

import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { runCliCommand } from "../../shared/cli-process.ts";
import {
	DEFAULT_LIMIT_GROUP,
	type LimitResets,
	type SubscriptionReading,
	type SubscriptionSource,
	type UsageWindow,
} from "../usage/sources.ts";
import { checkClaudeCli, claudePlanName } from "./claude-cli.ts";
import { type ClaudeEnvironment, claudeCommandEnvironment } from "./claude-environment.ts";
import { ClaudeCodeProviderKind } from "./contract.ts";
import { CLAUDE_CODE_PROVIDER_ID, CLAUDE_CODE_PROVIDER_NAME } from "./own.ts";

/** With the resets its page offers a person ("cedar_ember"), which the endpoint leaves out unless asked. */
const USAGE_URL = "https://api.anthropic.com/api/oauth/usage?cedar_ember=1";
/** Who asks: this plugin, never Claude Code. */
const USAGE_AGENT = "michalvavra-pi-roam-plugins/0.1.0 (claude-code-provider)";
const USAGE_TIMEOUT_MS = 20_000;
const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** An entry of the answer's `limits`. Fields are unknown until read: the endpoint is undocumented. */
type ReportedLimit = {
	readonly kind?: unknown;
	readonly group?: unknown;
	readonly percent?: unknown;
	readonly percent_precise?: unknown;
	readonly resets_at?: unknown;
	readonly scope?: { readonly model?: { readonly display_name?: unknown } | null } | null;
};

/** One of the answer's older, fixed windows. */
type FixedWindow = { readonly utilization?: unknown; readonly resets_at?: unknown } | null;

/** The endpoint's answer, as far as it is read. */
export type ClaudeUsageBody = {
	readonly limits?: unknown;
	readonly five_hour?: FixedWindow;
	readonly seven_day?: FixedWindow;
	readonly seven_day_sonnet?: FixedWindow;
	readonly seven_day_opus?: FixedWindow;
	readonly cedar_ember?: unknown;
};

/** The endpoint's block of resets, as far as it is read. Its grants' ids are not: with one a reset could be used. */
type ReportedResets = {
	readonly eligible?: unknown;
	readonly cooldown_until?: unknown;
	readonly grants?: unknown;
} | null;

/** A grant of resets. */
type ReportedGrant = {
	readonly resets_left?: unknown;
	readonly starts_at?: unknown;
	readonly ends_at?: unknown;
	readonly paused?: unknown;
	readonly clears?: unknown;
} | null;

/** The endpoint's words for the limits a reset clears. */
const CLEARED_PERIODS: ReadonlyMap<string, string> = new Map([
	["five_hour", "5h"],
	["session", "5h"],
	["seven_day", "7d"],
	["weekly", "7d"],
]);

/** The fixed windows, with the ids they always had. */
const FIXED_WINDOWS = [
	{ field: "five_hour", id: "5h:claude", name: "Claude", period: "5h", windowMs: FIVE_HOURS_MS, model: undefined },
	{ field: "seven_day", id: "7d:claude", name: "Claude", period: "7d", windowMs: WEEK_MS, model: undefined },
	{ field: "seven_day_sonnet", id: "7d:sonnet", name: "Sonnet", period: "7d", windowMs: WEEK_MS, model: "Sonnet" },
	{ field: "seven_day_opus", id: "7d:opus", name: "Opus", period: "7d", windowMs: WEEK_MS, model: "Opus" },
] as const;

const isUsedFigure = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** How much is used, within 0 to 100, and when it resets, when the answer says so. */
function usedFigures(used: number, resetsAt: unknown): Pick<UsageWindow, "usedPercent" | "resetsAt"> {
	const resets = typeof resetsAt === "string" ? Date.parse(resetsAt) : Number.NaN;
	return {
		usedPercent: Math.min(100, Math.max(0, used)),
		// A parsed date is epoch milliseconds: the brand is made here.
		...(Number.isFinite(resets) ? { resetsAt: resets as EpochMs } : {}),
	};
}

/** The models a limit of `model` alone counts, by their ids: "Fable" is `claude-fable-5-1`. No `model`: every one. */
function countedModels(model: string | undefined): Pick<UsageWindow, "modelPrefixes"> {
	if (model === undefined) return {};
	const words = model.toLowerCase().match(/[a-z0-9]+/gu) ?? [];
	return { modelPrefixes: [["claude", ...words.filter((word) => word !== "claude")].join("-")] };
}

/** The length of a limit named `kind` in `group`; an unknown one has none. */
function limitLength(kind: string, group: string): Pick<UsageWindow, "period" | "windowMs"> {
	if (/session|five_hour|5h/u.test(kind) || group === "session" || group === "five_hour") {
		return { period: "5h", windowMs: FIVE_HOURS_MS };
	}
	if (/weekly|seven_day|7d/u.test(kind) || group === "weekly") return { period: "7d", windowMs: WEEK_MS };
	return { period: "limit" };
}

function windowOfLimit(limit: ReportedLimit, index: number): UsageWindow | undefined {
	const used = typeof limit.percent_precise === "number" ? limit.percent_precise : limit.percent;
	if (!isUsedFigure(used)) return undefined;
	const kind = typeof limit.kind === "string" ? limit.kind : "limit";
	const group = typeof limit.group === "string" ? limit.group : "";
	const named = limit.scope?.model?.display_name;
	const model = typeof named === "string" && named !== "" ? named : undefined;
	const name = model ?? "Claude";
	return {
		id: `${kind}:${name}:${index}`,
		name,
		...limitLength(kind, group),
		...countedModels(model),
		...usedFigures(used, limit.resets_at),
	};
}

/** A date the endpoint gives: `null` where it gives none, `undefined` for one that can't be read. */
function reportedTime(value: unknown): number | null | undefined {
	if (value === undefined || value === null) return null;
	const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isFinite(time) ? time : undefined;
}

/** The periods of the limits `clears` names; `undefined` where it names none, or one not known here. */
function clearedPeriods(clears: unknown): readonly string[] | undefined {
	const periods = (Array.isArray(clears) ? clears : [clears]).map((word) =>
		typeof word === "string" ? CLEARED_PERIODS.get(word) : undefined,
	);
	if (periods.length === 0 || periods.some((period) => period === undefined)) return undefined;
	return [...new Set(periods as string[])].sort();
}

/**
 * The resets a person can use at `now`; `undefined`: none, or the answer doesn't clearly say. A grant that hasn't
 * started, is over, is paused or can't be read whole doesn't count: better none than one that isn't there.
 */
export function parseClaudeLimitResets(body: ClaudeUsageBody, now: number): LimitResets | undefined {
	const block = body.cedar_ember as ReportedResets | undefined;
	if (typeof block !== "object" || block === null || block.eligible !== true) return undefined;
	const cooldown = reportedTime(block.cooldown_until);
	if (cooldown === undefined || (cooldown !== null && cooldown > now)) return undefined;
	// Each grant's fields are checked as they are read.
	const grants = Array.isArray(block.grants) ? (block.grants as ReportedGrant[]) : [];
	const usable = grants.flatMap((grant) => {
		const left = grant?.resets_left;
		if (typeof left !== "number" || !Number.isInteger(left) || left <= 0) return [];
		const [starts, ends] = [reportedTime(grant?.starts_at), reportedTime(grant?.ends_at)];
		const isPaused = grant?.paused !== undefined && grant.paused !== null && grant.paused !== false;
		if (isPaused || starts === undefined || ends === undefined) return [];
		if ((starts !== null && starts > now) || (ends !== null && ends <= now)) return [];
		return [{ left, ends, periods: clearedPeriods(grant?.clears) }];
	});
	const [first] = usable;
	if (first === undefined) return undefined;
	const expiries = usable.flatMap(({ ends }) => (ends === null ? [] : [ends]));
	// Said only where it is true of every one of them.
	const isAlike = usable.every(({ periods }) => periods?.join() === first.periods?.join());
	return {
		available: usable.reduce((sum, { left }) => sum + left, 0),
		// The brand is made here: a parsed date is epoch milliseconds.
		...(expiries.length > 0 ? { expiresAt: Math.min(...expiries) as EpochMs } : {}),
		...(isAlike && first.periods !== undefined ? { periods: [...first.periods] } : {}),
	};
}

/** The windows of the endpoint's answer: its `limits`, or the fixed windows of an answer without any. */
export function parseClaudeUsage(body: ClaudeUsageBody): UsageWindow[] {
	// Each entry's fields are checked as they are read.
	const limits = Array.isArray(body.limits) ? (body.limits as (ReportedLimit | null)[]) : [];
	const windows = limits.flatMap((limit, index) => (limit && windowOfLimit(limit, index)) ?? []);
	if (windows.length > 0) return windows;
	return FIXED_WINDOWS.flatMap(({ field, model, ...window }) => {
		const reported = body[field];
		if (!isUsedFigure(reported?.utilization)) return [];
		return [{ ...window, ...countedModels(model), ...usedFigures(reported.utilization, reported.resets_at) }];
	});
}

/** The usage of the account Claude Code is logged in with. Throws in words a person can act on, never with the token. */
export async function readClaudeUsage(env: ClaudeEnvironment, signal?: AbortSignal): Promise<SubscriptionReading> {
	const check = await checkClaudeCli(env, signal);
	if (check.kind === "missing") throw new Error("The Claude Code CLI (claude) was not found.");
	if (check.kind === "unreadable") throw new Error(check.detail);
	if (check.kind === "signedOut") throw new Error("Claude Code is not signed in. Run `claude auth login`.");
	const credential = await readClaudeCredential(env, signal);
	if (credential === undefined) throw new Error("Claude Code's sign-in could not be read on this machine.");
	if (credential.expiresAt !== undefined && credential.expiresAt <= Date.now()) {
		throw new Error("Claude Code's sign-in has expired. Run `claude auth login`.");
	}
	const deadline = AbortSignal.timeout(USAGE_TIMEOUT_MS);
	const response = await fetch(USAGE_URL, {
		headers: {
			authorization: `Bearer ${credential.accessToken}`,
			"anthropic-beta": "oauth-2025-04-20",
			accept: "application/json",
			"user-agent": USAGE_AGENT,
		},
		// The token must not follow a redirect.
		redirect: "error",
		signal: signal === undefined ? deadline : AbortSignal.any([deadline, signal]),
	});
	if (!response.ok) throw new Error(`Anthropic's usage endpoint answered ${response.status}.`);
	// Anthropic's answer: the parsers check each field they read.
	const body = (await response.json()) as ClaudeUsageBody;
	const windows = parseClaudeUsage(body);
	const limitResets = parseClaudeLimitResets(body, Date.now());
	const plan = claudePlanName(check);
	const { account } = check;
	// The overview is a state, and Chord sends none with an undefined field.
	return {
		...(plan === undefined ? {} : { plan }),
		...(account === undefined ? {} : { account }),
		...(limitResets === undefined ? {} : { limitResets }),
		windows,
	};
}

/** Claude's subscription in the usage plugin. */
export const CLAUDE_USAGE_SOURCE: SubscriptionSource = {
	id: CLAUDE_CODE_PROVIDER_ID,
	title: CLAUDE_CODE_PROVIDER_NAME,
	manageUrl: "https://claude.ai/settings/usage",
	billing: "subscription",
	providerKind: ClaudeCodeProviderKind.name,
	// Anthropic leaves out the five hours at times: that says nothing of what is left of them.
	limitGroups: [{ key: DEFAULT_LIMIT_GROUP, periods: ["5h", "7d"] }],
	read: (ctx) => readClaudeUsage(process.env, ctx.abortSignal),
};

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
