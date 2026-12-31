// Antigravity's subscription usage: what `agy usage --json` reports per model group and window (the fraction left and
// when it resets), with the account and its plan. agy counts what is left; the overview shows what is used.

import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { redactedStart, redactSecrets } from "../../shared/secret-redaction.ts";
import type { LimitGroup, SubscriptionReading, UsageWindow } from "../usage/sources.ts";
import { fieldsOf } from "./acp-updates.ts";
import { readAgyAccount, readAgyPlan } from "./agy-check.ts";
import { type AgyEnvironment, requireAgyCommand, runAgyCommand } from "./agy-cli.ts";

/** The limits agy has for each of its groups, as `USAGE_PERIODS` names them. */
const AGY_LIMIT_PERIODS = ["5h", "7d"];

/** Antigravity's models by the limits they share, each group labelled as `usageGroupName` names its windows. */
export const AGY_LIMIT_GROUPS: readonly LimitGroup[] = [
	{ key: "gemini", label: "Gemini", modelPrefixes: ["gemini"], periods: AGY_LIMIT_PERIODS },
	{ key: "claude-gpt", label: "Claude & GPT", modelPrefixes: ["claude", "gpt"], periods: AGY_LIMIT_PERIODS },
];

const USAGE_TIMEOUT_MS = 20_000;
const ERROR_LENGTH = 300;

/** Antigravity's usage for the account this machine's `agy` is logged in to, or an error a person can act on. */
export async function readAgyUsage(env: AgyEnvironment, signal?: AbortSignal): Promise<SubscriptionReading> {
	const command = requireAgyCommand(env);
	const usage = await runAgyCommand(command, ["usage", "--json"], { env, timeoutMs: USAGE_TIMEOUT_MS, signal });
	if (usage.timedOut) throw new Error("`agy usage` timed out.");
	if (usage.code !== 0 && !usage.stdout.includes("{")) {
		const output = redactedStart(`${usage.stderr}\n${usage.stdout}`.trim(), ERROR_LENGTH);
		throw new Error(output === "" ? "`agy usage` failed." : output);
	}
	const windows = parseAgyUsage(usage.stdout);
	const account = await readAgyAccount(command, { env, signal });
	const plan = await readAgyPlan(command, { env, signal });
	return {
		...(plan === undefined ? {} : { plan }),
		...(account === undefined ? {} : { account }),
		windows,
	};
}

/** Reads `agy usage --json`'s output into the windows the overview shows. */
export function parseAgyUsage(stdout: string): UsageWindow[] {
	// agy may print a line of its own first.
	const start = stdout.indexOf("{");
	if (start < 0) throw new Error("`agy usage --json` gave no JSON.");
	const { status, response, command } = fieldsOf(JSON.parse(stdout.slice(start)));
	if (status !== "SUCCESS") {
		const said = typeof response === "string" ? redactSecrets(response.trim()) : "";
		throw new Error(said === "" ? "`agy usage` failed." : said);
	}
	const { groups } = fieldsOf(fieldsOf(command).data);
	const windows: UsageWindow[] = [];
	for (const group of Array.isArray(groups) ? groups : []) {
		const { name, buckets } = fieldsOf(group);
		const label = typeof name === "string" ? usageGroupName(name) : "";
		for (const bucket of Array.isArray(buckets) ? buckets : []) {
			const window = usageWindowOf(label, bucket, windows.length);
			if (window !== undefined) windows.push(window);
		}
	}
	return windows;
}

/** "Gemini Models" is "Gemini" and "Claude and GPT models" is "Claude & GPT"; other names stand as they are. */
export function usageGroupName(name: string): string {
	if (/^gemini\b/i.test(name)) return "Gemini";
	if (/^claude and gpt\b/i.test(name)) return "Claude & GPT";
	return name.replace(/\s+models?$/i, "");
}

const HOUR_MS = 60 * 60 * 1000;

/** agy's names of its windows. One it adds later shows under its own name, without a length. */
const USAGE_PERIODS: Readonly<Record<string, Pick<UsageWindow, "period" | "windowMs">>> = {
	weekly: { period: "7d", windowMs: 7 * 24 * HOUR_MS },
	"5h": { period: "5h", windowMs: 5 * HOUR_MS },
	daily: { period: "1d", windowMs: 24 * HOUR_MS },
};

/** One bucket of group `name` as a window; `position` tells one without an id or a window name from the others. */
function usageWindowOf(name: string, bucket: unknown, position: number): UsageWindow | undefined {
	const { id, window, remaining_fraction: left, reset_time: resetTime } = fieldsOf(bucket);
	if (typeof left !== "number" || !Number.isFinite(left)) return undefined;
	const windowName = typeof window === "string" ? window : "window";
	const resetsAt = typeof resetTime === "string" ? Date.parse(resetTime) : Number.NaN;
	return {
		id: `${name}:${typeof id === "string" && id !== "" ? id : String(window ?? position)}`,
		name,
		// Of a group agy adds later no models are known: under its own name it counts none.
		group: AGY_LIMIT_GROUPS.find(({ label }) => label === name)?.key ?? name,
		usedPercent: Math.min(100, Math.max(0, (1 - left) * 100)),
		// The brand is made here: agy's time, read as milliseconds.
		...(Number.isFinite(resetsAt) ? { resetsAt: resetsAt as EpochMs } : {}),
		...(USAGE_PERIODS[windowName] ?? { period: windowName }),
	};
}
