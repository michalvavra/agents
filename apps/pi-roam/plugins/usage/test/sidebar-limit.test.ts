// Which limit the sidebar's ring shows, and what it says of it: the choice, and what stands in where it isn't reported.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type EpochMs, NO_TIME } from "@earendil-works/pi-roam/v1";
import { DEFAULT_SIDEBAR_LIMIT, type SidebarLimit, type UsageReport } from "../contract.ts";
import { messages } from "../messages.ts";
import { shownLimit, sidebarLimitKey, sidebarLimitOptions } from "../sidebar-limit.ts";
import { usageLimit } from "../sources.ts";
import { PAID, PLAN } from "./held-usage.ts";

const NOW = Date.UTC(2026, 11, 29, 12);
const HOUR = 3_600_000;
// The brand only marks milliseconds since the epoch.
const READ = NOW as EpochMs;
const OPTIONS = { t: messages, locale: "en", now: NOW };
const MOST_USED: SidebarLimit = { kind: "mostUsed" };

const CLAUDE: UsageReport = {
	id: "claude-code",
	title: "Claude Code",
	...PLAN,
	windows: [
		// Claude's own id: it ends with the window's place in the answer.
		{ ...usageLimit("Claude", 168, 11.4, new Date(NOW + 40 * HOUR)), id: "weekly_all:Claude:3" },
		usageLimit("Claude", 5, 20),
		usageLimit("Fable", 168, 62),
	],
	checkedAt: READ,
};
const GEMINI: UsageReport = {
	id: "antigravity",
	title: "Antigravity",
	...PLAN,
	windows: [usageLimit("Gemini", 5, 71.6)],
	checkedAt: READ,
};
const RADIUS: UsageReport = {
	id: "radius",
	title: "Radius",
	...PAID,
	windows: [],
	credit: { remaining: 5, currency: "USD" },
	checkedAt: READ,
};

const text = (reports: readonly UsageReport[], chosen: SidebarLimit) => shownLimit(reports, chosen, OPTIONS)?.text;

describe("the shown limit", () => {
	it("is the chosen one, whatever its window's id and however little it is used", () => {
		assert.deepEqual(shownLimit([GEMINI, CLAUDE], DEFAULT_SIDEBAR_LIMIT, OPTIONS), {
			window: CLAUDE.windows[0],
			text: "Claude, week: 11% used",
		});
	});

	it("is the most used one when that is chosen, and says so", () => {
		assert.equal(text([RADIUS, CLAUDE, GEMINI], MOST_USED), "Most used limit: Gemini, 5h: 72% used");
	});

	it("is the most used one while the chosen one isn't reported, and names both", () => {
		const said = "Claude, week isn't reported. Most used limit instead: Gemini, 5h: 72% used";
		assert.equal(text([RADIUS, GEMINI], DEFAULT_SIDEBAR_LIMIT), said, "its plugin is off");
		const signedOut = { ...CLAUDE, windows: [], error: "Claude Code is not signed in." };
		assert.equal(text([signedOut, GEMINI], DEFAULT_SIDEBAR_LIMIT), said, "signed out");
	});

	it("keeps the last figure of a failed read, saying when it was read, until the limit has reset", () => {
		const failed = { ...CLAUDE, error: "It answered 503." };
		assert.match(
			text([failed, GEMINI], DEFAULT_SIDEBAR_LIMIT) ?? "",
			/^Claude, week: 11% used\. Couldn't refresh\. Last read Dec 29, 2026, .+\.$/,
		);
		const later = { ...OPTIONS, now: NOW + 41 * HOUR };
		assert.equal(
			shownLimit([failed, GEMINI], DEFAULT_SIDEBAR_LIMIT, later)?.text,
			"Claude, week isn't reported. Most used limit instead: Gemini, 5h: 72% used",
		);
	});

	it("is none while the chosen one's subscription wasn't read yet, or nothing has a limit", () => {
		const unread = { ...CLAUDE, windows: [], checkedAt: NO_TIME };
		assert.equal(text([unread, GEMINI], DEFAULT_SIDEBAR_LIMIT), undefined);
		assert.equal(text([RADIUS], DEFAULT_SIDEBAR_LIMIT), undefined);
		assert.equal(text([], MOST_USED), undefined);
	});
});

describe("the setting's options", () => {
	const labels = (reports: readonly UsageReport[], chosen: SidebarLimit = MOST_USED) =>
		sidebarLimitOptions(reports, chosen, OPTIONS).map(({ label }) => label);

	it("are the most used limit and every reported one, without prepaid credit", () => {
		assert.deepEqual(labels([RADIUS, CLAUDE, GEMINI], DEFAULT_SIDEBAR_LIMIT), [
			"Most used limit",
			"Claude, 5h",
			"Claude, week",
			"Fable, week",
			"Gemini, 5h",
		]);
	});

	it("keep a choice that isn't reported, marked, as the selected one", () => {
		const options = sidebarLimitOptions([GEMINI], DEFAULT_SIDEBAR_LIMIT, OPTIONS);
		assert.deepEqual(
			options.map(({ label }) => label),
			["Most used limit", "Gemini, 5h", "Claude, week (not reported)"],
		);
		assert.deepEqual(options.at(-1)?.value, sidebarLimitKey(DEFAULT_SIDEBAR_LIMIT));
	});

	it("tell two subscriptions' limits of one name apart, and list one reported twice once", () => {
		const other = { ...GEMINI, windows: [usageLimit("Claude", 5, 1), usageLimit("Claude", 5, 2)] };
		assert.deepEqual(labels([CLAUDE, other]), [
			"Most used limit",
			"Claude, 5h (Claude Code)",
			"Claude, week",
			"Fable, week",
			"Claude, 5h (Antigravity)",
		]);
	});
});
