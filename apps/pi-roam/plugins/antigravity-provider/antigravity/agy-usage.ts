// Antigravity's subscription usage: what `agy usage --json` reports per model group and window (the fraction left and
// when it resets), with the account's plan. agy counts what is left; the overview shows what is used.

import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { SubscriptionReading, UsageWindow } from "../../usage/contract.ts";
import { agyEnvironment, findAgy, runAgy } from "./agy-cli.ts";
import { agyPlan } from "./agy-plan.ts";

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

type Bucket = {
	readonly id?: unknown;
	readonly window?: unknown;
	readonly remaining_fraction?: unknown;
	readonly reset_time?: unknown;
};
type Group = { readonly name?: unknown; readonly buckets?: unknown };
type UsageBody = {
	readonly status?: unknown;
	readonly response?: unknown;
	readonly command?: { readonly data?: { readonly groups?: unknown } };
};

/** "Gemini Models" is "Gemini" and "Claude and GPT models" is "Claude & GPT"; other names stand as they are. */
export function groupName(name: string): string {
	if (/^gemini\b/i.test(name)) return "Gemini";
	if (/^claude and gpt\b/i.test(name)) return "Claude & GPT";
	return name.replace(/\s+models?$/i, "");
}

function windowOf(name: string): { period: string; windowMs?: number } {
	switch (name) {
		case "weekly":
			return { period: "7d", windowMs: 7 * DAY_MS };
		case "5h":
			return { period: "5h", windowMs: FIVE_HOURS_MS };
		case "daily":
			return { period: "1d", windowMs: DAY_MS };
		default:
			return { period: name };
	}
}

/** Reads `agy usage --json`'s output into the windows the overview shows. */
export function parseAgyUsage(stdout: string): UsageWindow[] {
	const start = stdout.indexOf("{");
	if (start < 0) throw new Error("`agy usage --json` gave no JSON.");
	const body = JSON.parse(stdout.slice(start)) as UsageBody;
	if (body.status !== "SUCCESS") {
		throw new Error(
			typeof body.response === "string" && body.response.trim() !== ""
				? body.response.trim()
				: "`agy usage` failed.",
		);
	}
	const groups = Array.isArray(body.command?.data?.groups) ? (body.command.data.groups as Group[]) : [];
	const windows: UsageWindow[] = [];
	for (const group of groups) {
		const groupLabel = typeof group.name === "string" ? groupName(group.name) : "";
		const buckets = Array.isArray(group.buckets) ? (group.buckets as Bucket[]) : [];
		for (const bucket of buckets) {
			const fraction = bucket.remaining_fraction;
			if (typeof fraction !== "number" || !Number.isFinite(fraction)) continue;
			const id =
				typeof bucket.id === "string" && bucket.id !== "" ? bucket.id : String(bucket.window ?? windows.length);
			const { period, windowMs } = windowOf(typeof bucket.window === "string" ? bucket.window : "window");
			const resets = typeof bucket.reset_time === "string" ? Date.parse(bucket.reset_time) : Number.NaN;
			windows.push({
				id: `${groupLabel}:${id}`,
				name: groupLabel,
				period,
				usedPercent: Math.min(100, Math.max(0, (1 - fraction) * 100)),
				...(Number.isFinite(resets) ? { resetsAt: resets as EpochMs } : {}),
				...(windowMs === undefined ? {} : { windowMs }),
			});
		}
	}
	return windows;
}

/** Antigravity's usage for the account this machine's `agy` is logged in to. */
export async function readAgyUsage(
	env: Record<string, string | undefined> = process.env,
	signal?: AbortSignal,
): Promise<SubscriptionReading> {
	const command = findAgy(env);
	if (command === undefined) throw new Error("The Antigravity CLI (agy) was not found.");
	const usage = await runAgy(command, ["usage", "--json"], env, 20_000, signal);
	signal?.throwIfAborted();
	if (usage.timedOut) throw new Error("`agy usage` timed out.");
	if (usage.code !== 0 && usage.stdout.indexOf("{") < 0) {
		const output = `${usage.stderr}\n${usage.stdout}`.trim().slice(0, 300);
		throw new Error(output === "" ? "`agy usage` failed." : output);
	}
	const windows = parseAgyUsage(usage.stdout);
	const account = await accountOf(command, env, signal);
	const plan = await agyPlan(command, agyEnvironment(env), signal).catch(() => undefined);
	return { plan, account, windows };
}

const SIGNED_IN_AS = /signed in as (\S+@\S+)/i;

async function accountOf(
	command: string,
	env: Record<string, string | undefined>,
	signal?: AbortSignal,
): Promise<string | undefined> {
	const status = await runAgy(command, ["login", "--status"], env, 10_000, signal).catch(() => undefined);
	return status === undefined ? undefined : SIGNED_IN_AS.exec(status.stdout)?.[1];
}
