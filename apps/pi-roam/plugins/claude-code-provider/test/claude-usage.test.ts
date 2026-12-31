// The usage endpoint's answers as the usage plugin's windows, whose ids its saved figures keep, and as the resets a
// person can use; and what is asked of the endpoint. Which account's credential is read for it: the configuration
// folder's, and the keychain's only for the default folder.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	type KeychainReader,
	parseClaudeLimitResets,
	parseClaudeUsage,
	readClaudeCredential,
	readClaudeUsage,
} from "../claude-usage.ts";
import { fakeClaudeCommand, testFolder } from "./claude-fixture.ts";

describe("Claude's usage windows", () => {
	it("reads the usage endpoint's limits into windows of used percent, reset and length", () => {
		const windows = parseClaudeUsage({
			limits: [
				{
					kind: "five_hour",
					group: "session",
					percent: 0,
					percent_precise: 0,
					resets_at: "2026-12-29T21:50:22+00:00",
				},
				{
					kind: "weekly_all",
					group: "weekly",
					percent: 10,
					percent_precise: 9.7,
					resets_at: "2026-12-31T13:00:00+00:00",
				},
				{
					kind: "weekly_scoped",
					group: "weekly",
					percent: 5,
					percent_precise: 4.9,
					resets_at: "2026-12-31T13:00:00+00:00",
					scope: { model: { display_name: "Fable" } },
				},
			],
		});
		assert.deepEqual(
			windows.map((w) => [w.name, w.period, w.usedPercent, w.resetsAt, w.windowMs]),
			[
				["Claude", "5h", 0, Date.parse("2026-12-29T21:50:22+00:00"), 5 * 60 * 60 * 1000],
				["Claude", "7d", 9.7, Date.parse("2026-12-31T13:00:00+00:00"), 7 * 24 * 60 * 60 * 1000],
				["Fable", "7d", 4.9, Date.parse("2026-12-31T13:00:00+00:00"), 7 * 24 * 60 * 60 * 1000],
			],
		);
	});

	it("counts every model in a limit of no model, and a model's alone in its own", () => {
		const limits = [
			{ kind: "weekly_all", percent: 1 },
			{ kind: "weekly_scoped", percent: 2, scope: { model: { display_name: "Fable" } } },
			{ kind: "weekly_scoped", percent: 3, scope: { model: { display_name: "Claude Opus 5.5" } } },
		];
		assert.deepEqual(
			parseClaudeUsage({ limits }).map(({ modelPrefixes }) => modelPrefixes),
			[undefined, ["claude-fable"], ["claude-opus-5-5"]],
		);
		const fixed = parseClaudeUsage({ seven_day: { utilization: 1 }, seven_day_sonnet: { utilization: 2 } });
		assert.deepEqual(
			fixed.map(({ modelPrefixes }) => modelPrefixes),
			[undefined, ["claude-sonnet"]],
		);
	});

	it("falls back to the plain five-hour and weekly figures", () => {
		const windows = parseClaudeUsage({
			five_hour: { utilization: 20, resets_at: "2026-12-29T21:50:22Z" },
			seven_day: { utilization: 13, resets_at: "2027-01-05T16:50:22Z" },
		});
		assert.deepEqual(
			windows.map((w) => [w.id, w.name, w.period, w.usedPercent]),
			[
				["5h:claude", "Claude", "5h", 20],
				["7d:claude", "Claude", "7d", 13],
			],
		);
	});

	it("leaves out what has no figure and keeps the rest's ids", () => {
		const windows = parseClaudeUsage({ limits: [null, { kind: "odd" }, { kind: "monthly", percent: 120 }] });
		assert.deepEqual(windows, [{ id: "monthly:Claude:2", name: "Claude", period: "limit", usedPercent: 100 }]);
	});
});

describe("Claude's limit resets", () => {
	const NOW = Date.UTC(2026, 11, 30);
	const GRANT = {
		id: "grant-secret",
		resets_left: 1,
		starts_at: "2026-12-01T00:00:00Z",
		ends_at: "2027-01-04T00:00:00Z",
		paused: false,
		clears: ["seven_day"],
	};
	const read = (block: unknown) => parseClaudeLimitResets({ cedar_ember: block }, NOW);
	const of = (...grants: unknown[]) => read({ eligible: true, grants });

	it("are counted over the grants that can be used, with the soonest end and what they clear", () => {
		assert.deepEqual(of(GRANT, { ...GRANT, resets_left: 2, ends_at: "2027-02-01T00:00:00Z" }), {
			available: 3,
			expiresAt: Date.UTC(2027, 0, 4),
			periods: ["7d"],
		});
		assert.deepEqual(of({ resets_left: 1 }), { available: 1 }, "without an end, or what it clears");
	});

	it("say what they clear only where it is known, and the same for all", () => {
		assert.equal(of({ ...GRANT, clears: ["seven_day", "something_new"] })?.periods, undefined);
		assert.equal(of(GRANT, { ...GRANT, clears: ["five_hour"] })?.periods, undefined);
		// A word every object of JavaScript has is none of the endpoint's either.
		for (const word of ["toString", "constructor", "__proto__"])
			assert.equal(of({ ...GRANT, clears: [word] })?.periods, undefined, word);
	});

	it("are none where the endpoint has none, doesn't say, or says it in a way not known", () => {
		const unread = [
			undefined,
			null,
			"yes",
			{},
			{ eligible: false, grants: [GRANT] },
			{ eligible: true, grants: "one" },
		];
		for (const block of unread) assert.equal(read(block), undefined, JSON.stringify(block));
		const unusable = [
			null,
			{ ...GRANT, resets_left: 0 },
			{ ...GRANT, resets_left: "1" },
			{ ...GRANT, resets_left: 1.5 },
			{ ...GRANT, paused: true },
			{ ...GRANT, paused: "no" },
			{ ...GRANT, starts_at: "2027-01-01T00:00:00Z" },
			{ ...GRANT, ends_at: "2026-12-29T00:00:00Z" },
			{ ...GRANT, ends_at: "soon" },
		];
		for (const grant of unusable) assert.equal(of(grant), undefined, JSON.stringify(grant));
		const cooling = { eligible: true, grants: [GRANT], cooldown_until: "2026-12-31T00:00:00Z" };
		assert.equal(read(cooling), undefined);
	});

	it("are asked for in the plugin's own name, and kept without the ids that could use one", async (t) => {
		const folder = await testFolder(t);
		const oauth = { accessToken: "made-up-token" };
		await writeFile(join(folder, ".credentials.json"), JSON.stringify({ claudeAiOauth: oauth }));
		const ends_at = new Date(Date.now() + 60_000).toISOString();
		const body = {
			limits: [],
			cedar_ember: { eligible: true, next_grant_id: GRANT.id, grants: [{ ...GRANT, ends_at }] },
		};
		const asked = t.mock.method(globalThis, "fetch", async () => Response.json(body)).mock;
		const reading = await readClaudeUsage({
			PATH: process.env.PATH,
			PI_CLAUDE_CODE_COMMAND: await fakeClaudeCommand(folder),
			CLAUDE_CONFIG_DIR: folder,
		});
		assert.equal(reading.limitResets?.available, 1);
		assert.doesNotMatch(JSON.stringify(reading), /grant-secret/);
		assert.equal(asked.calls.length, 1);
		// What `fetch` was called with: the mock types none.
		const [url, init] = asked.calls[0]?.arguments as unknown as [
			string,
			{ readonly headers: Record<string, string> },
		];
		assert.equal(url, "https://api.anthropic.com/api/oauth/usage?cedar_ember=1");
		assert.match(init.headers["user-agent"] ?? "", /^michalvavra-pi-roam-plugins\//);
	});
});

const stored = (accessToken: string) => JSON.stringify({ claudeAiOauth: { accessToken, expiresAt: 5 } });
const defaultKeychain: KeychainReader = async () => stored("default account");

describe("Claude Code's credential", () => {
	for (const name of ["CLAUDE_CONFIG_DIR", "PI_CLAUDE_CODE_CONFIG_DIR"]) {
		it(`is none for a ${name} without one, never the default account's`, async (t) => {
			const folder = await testFolder(t);
			let asked = 0;
			const keychain: KeychainReader = async (signal) => {
				asked += 1;
				return defaultKeychain(signal);
			};
			assert.equal(await readClaudeCredential({ [name]: folder }, undefined, keychain), undefined);
			assert.equal(asked, 0);
		});

		it(`is ${name}'s own file`, async (t) => {
			const folder = await testFolder(t);
			await writeFile(join(folder, ".credentials.json"), stored("own account"));
			assert.deepEqual(await readClaudeCredential({ [name]: folder }, undefined, defaultKeychain), {
				accessToken: "own account",
				expiresAt: 5,
			});
		});
	}

	it("comes from the keychain for the default folder without a file", async (t) => {
		// `homedir` follows this variable, so the person's own folder stays unread.
		const variable = process.platform === "win32" ? "USERPROFILE" : "HOME";
		const before = process.env[variable];
		t.after(() => {
			if (before === undefined) delete process.env[variable];
			else process.env[variable] = before;
		});
		process.env[variable] = await testFolder(t);
		await mkdir(join(homedir(), ".claude"));
		assert.deepEqual(await readClaudeCredential({}, undefined, defaultKeychain), {
			accessToken: "default account",
			expiresAt: 5,
		});
	});

	it("is none in a file without a token", async (t) => {
		const folder = await testFolder(t);
		for (const text of ["no json", "null", "{}", '{"claudeAiOauth":{"accessToken":1}}']) {
			await writeFile(join(folder, ".credentials.json"), text);
			assert.equal(await readClaudeCredential({ CLAUDE_CONFIG_DIR: folder }), undefined, text);
		}
	});
});
