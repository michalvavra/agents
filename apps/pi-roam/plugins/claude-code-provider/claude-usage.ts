// Claude's subscription usage for the usage plugin: the plan limits Anthropic's usage endpoint reports for Claude
// Code's own sign-in, what `/usage` shows in Claude Code. The OAuth token goes to that endpoint only.

import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { SubscriptionReading, SubscriptionSource, UsageWindow } from "../usage/sources.ts";
import { checkClaudeCli, claudePlanName } from "./claude-cli.ts";
import { readClaudeCredential } from "./claude-credentials.ts";
import type { ClaudeEnvironment } from "./claude-environment.ts";
import { CLAUDE_CODE_PROVIDER_ID, CLAUDE_CODE_PROVIDER_NAME } from "./own.ts";

const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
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
};

/** The fixed windows, with the ids they always had. */
const FIXED_WINDOWS = [
	{ field: "five_hour", id: "5h:claude", name: "Claude", period: "5h", windowMs: FIVE_HOURS_MS },
	{ field: "seven_day", id: "7d:claude", name: "Claude", period: "7d", windowMs: WEEK_MS },
	{ field: "seven_day_sonnet", id: "7d:sonnet", name: "Sonnet", period: "7d", windowMs: WEEK_MS },
	{ field: "seven_day_opus", id: "7d:opus", name: "Opus", period: "7d", windowMs: WEEK_MS },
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
	const model = limit.scope?.model?.display_name;
	const name = typeof model === "string" && model !== "" ? model : "Claude";
	return { id: `${kind}:${name}:${index}`, name, ...limitLength(kind, group), ...usedFigures(used, limit.resets_at) };
}

/** The windows of the endpoint's answer: its `limits`, or the fixed windows of an answer without any. */
export function parseClaudeUsage(body: ClaudeUsageBody): UsageWindow[] {
	// Each entry's fields are checked as they are read.
	const limits = Array.isArray(body.limits) ? (body.limits as (ReportedLimit | null)[]) : [];
	const windows = limits.flatMap((limit, index) => (limit && windowOfLimit(limit, index)) ?? []);
	if (windows.length > 0) return windows;
	return FIXED_WINDOWS.flatMap(({ field, ...window }) => {
		const reported = body[field];
		if (!isUsedFigure(reported?.utilization)) return [];
		return [{ ...window, ...usedFigures(reported.utilization, reported.resets_at) }];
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
		},
		// The token must not follow a redirect.
		redirect: "error",
		signal: signal === undefined ? deadline : AbortSignal.any([deadline, signal]),
	});
	if (!response.ok) throw new Error(`Anthropic's usage endpoint answered ${response.status}.`);
	// Anthropic's answer: `parseClaudeUsage` checks each field it reads.
	const windows = parseClaudeUsage((await response.json()) as ClaudeUsageBody);
	const plan = claudePlanName(check);
	const { account } = check;
	// The overview is a state, and Chord sends none with an undefined field.
	return { ...(plan === undefined ? {} : { plan }), ...(account === undefined ? {} : { account }), windows };
}

/** Claude's subscription in the usage plugin. */
export const CLAUDE_USAGE_SOURCE: SubscriptionSource = {
	id: CLAUDE_CODE_PROVIDER_ID,
	title: CLAUDE_CODE_PROVIDER_NAME,
	manageUrl: "https://claude.ai/settings/usage",
	billing: "subscription",
	read: (ctx) => readClaudeUsage(process.env, ctx.abortSignal),
};
