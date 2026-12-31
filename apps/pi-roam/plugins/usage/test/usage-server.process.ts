// Usage on a real server with a scripted provider, where a restart or a session's worker is the point: what comes back
// after a restart, what the sessions' own files say, and the agents' tools. A server for each case, as each counts the
// provider's reads. Rights and failed reads are in `usage-server.test.ts`.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import {
	arr,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	epochNow,
	type KindName,
	NO_TIME,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import {
	owner,
	person,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { type HeldThing, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { UNNEEDED_BUILT_INS } from "../../../shared/unneeded-built-ins.ts";
import type { AvailableModels } from "../available-models.ts";
import {
	DEFAULT_SIDEBAR_LIMIT,
	FRESH_FIGURES_MS,
	KeptReport,
	type PreferenceEdit,
	type SidebarLimit,
	type UsageSnapshotV1,
} from "../contract.ts";
import { usagePlugin } from "../plugin.ts";
import { SavedValue } from "../saved-value.server.ts";
import { type SubscriptionReading, type SubscriptionSource, SubscriptionSources, usageLimit } from "../sources.ts";
import { SuggestionEntry } from "../suggestion-record.ts";
import { PLAN } from "./held-usage.ts";
import { piOf, USAGE_PLUGIN, type UsageReference, withUsage } from "./served-usage.ts";

const LIMIT = usageLimit("Acme", 5, 40);
/** The kind of `TEST_MODEL_PROVIDER`'s things: made there, and not exported. */
const FAUX_KIND = "pi.test-model-provider.faux" as KindName;
/** What a report of `ACME` has beside its figures. */
const { covered: _covered, ...PLAN_DECLARED } = PLAN;
const DECLARED = { ...PLAN_DECLARED, providerKind: FAUX_KIND };

let server: TestServer;
let pi: WorkspaceId;
/** What the provider does when it is read, and how often it was. */
let readAcme: SubscriptionSource["read"];
let reads: number;

const ACME: SubscriptionSource = {
	id: "acme",
	title: "Acme",
	billing: "subscription",
	providerKind: FAUX_KIND,
	read: (ctx) => {
		reads += 1;
		return readAcme(ctx);
	},
};
const PROVIDER = {
	name: "acme.provider",
	facet: defineFacet((_host, self) => self.contribute(SubscriptionSources, [ACME])),
};

beforeEach(async () => {
	reads = 0;
	readAcme = async () => ({ plan: "Pro", windows: [LIMIT] });
	server = await testServer(
		{ plugins: [USAGE_PLUGIN, TEST_MODEL_PROVIDER], facets: [PROVIDER], leaveOut: UNNEEDED_BUILT_INS },
		context,
	);
	pi = await piOf(server);
});
afterEach(() => server?.close(context));

/** Waits until the figures are on the disk: nobody who refreshes waits for that. */
async function saved(): Promise<void> {
	const { cacheDir } = (await server.host.registry(ServerRuntime, context)).value;
	const file = new SavedValue(join(cacheDir, usagePlugin.name, "subscriptions.json"), arr(KeptReport));
	while ((await file.read()) === undefined) await nextTurn();
}

describe("the Usage thing", () => {
	it("has its figures, the sidebar's limit and the preferences again after a restart, without reading", async () => {
		const limit: SidebarLimit = { kind: "limit", source: "gone", name: "Nobody's", period: "5h" };
		const rule = { source: "acme", group: "default", name: "Acme", onlySelected: false, families: [], models: [] };
		const admin = await person(server, { name: "Ada", in: [pi], role: "admin" }, context);
		const before = await withUsage(server, admin, async (usage, ctx) => {
			assert.deepEqual(
				await until(usage.sidebarLimit!, () => true, within("the default limit", ctx)),
				DEFAULT_SIDEBAR_LIMIT,
			);
			assert.deepEqual(await until(usage.modelPreferences!, () => true, within("the default rules", ctx)), {
				enabled: false,
				rules: [{ ...rule, tier: "use" }],
			});
			await usage.setSidebarLimit!({ limit }, ctx);
			const edits: readonly PreferenceEdit[] = [
				{ kind: "enable", on: true },
				{ kind: "move", source: "acme", group: "default", tier: "avoid", before: null },
				{ kind: "family", source: "acme", group: "default", family: "faux", on: true },
				{ kind: "enable", on: false },
			];
			for (const edit of edits) await usage.editModelPreferences!({ edit }, ctx);
			await usage.refresh!({}, ctx);
			return until(usage.snapshot!, ({ checkedAt }) => checkedAt !== NO_TIME, within("figures", ctx));
		});
		await saved();
		server = await server.restart(context);
		// Another person: what was chosen is everyone's.
		const reader = await person(server, { name: "Rae", in: [pi], role: "participant" }, context);
		await withUsage(server, reader, async (usage, ctx) => {
			assert.deepEqual(
				await until(usage.snapshot!, ({ checkedAt }) => checkedAt !== NO_TIME, within("figures", ctx)),
				before,
			);
			assert.deepEqual(await until(usage.sidebarLimit!, () => true, within("the limit", ctx)), limit);
			assert.deepEqual(await until(usage.modelPreferences!, () => true, within("the rules", ctx)), {
				enabled: false,
				rules: [{ ...rule, tier: "avoid", families: ["faux"] }],
			});
		});
		assert.equal(reads, 1);
	});

	it("still has the figures an earlier version of the plugin kept", async () => {
		const { cacheDir } = (await server.host.registry(ServerRuntime, context)).value;
		const old = { id: "acme", title: "Acme", plan: "Old", windows: [LIMIT], checkedAt: epochNow() };
		await mkdir(join(cacheDir, usagePlugin.name), { recursive: true });
		await writeFile(join(cacheDir, usagePlugin.name, "subscriptions.json"), JSON.stringify([old]));
		server = await server.restart(context);
		await withUsage(server, await owner(server, context), async (usage, ctx) => {
			const { reports } = await until(
				usage.snapshot!,
				({ checkedAt }) => checkedAt !== NO_TIME,
				within("figures", ctx),
			);
			assert.deepEqual(reports, [{ ...old, ...DECLARED }]);

			// Shown at once, but read again however young: they don't say which models they count.
			readAcme = async () => {
				throw new Error("Acme is down.");
			};
			await usage.refresh!({ maxAge: FRESH_FIGURES_MS }, ctx);
			assert.equal(reads, 1);
			const failed = await until(
				usage.snapshot!,
				({ reports: [acme] }) => !!acme?.error,
				within("the failure", ctx),
			);
			assert.deepEqual(
				failed.reports,
				[{ ...old, ...DECLARED, error: "Acme is down." }],
				"still shown, not covered",
			);
			readAcme = async () => ({ windows: [LIMIT] });
			await usage.refresh!({}, ctx);
			await usage.refresh!({ maxAge: FRESH_FIGURES_MS }, ctx);
			assert.equal(reads, 2, "figures that say it stand while they are young");
			assert.equal(usage.snapshot!.value.reports[0]?.covered, true);
		});
	});
});

describe("the sessions' stats", () => {
	it("count what a subscription covers apart from what was paid", async () => {
		// The harness makes a real session; the store beside the server's data is this case's own, with two answers.
		const harness = await testHarness(server, { plugins: [USAGE_PLUGIN] }, context);
		try {
			const folder = join(server.dataDir, "workers", harness.session);
			await mkdir(folder, { recursive: true });
			const store = new DatabaseSync(join(folder, "store.sqlite"));
			store.exec(`CREATE TABLE "pi.harness.durable:entries" ("id" INTEGER PRIMARY KEY, "record" TEXT)`);
			const add = store.prepare(`INSERT INTO "pi.harness.durable:entries" VALUES (?, ?)`);
			for (const [id, provider, total] of [
				[1, ACME.id, 3],
				[2, "paid-by-use", 2],
			] as const) {
				const usage = { input: 10, totalTokens: 10, cost: { total } };
				const message = { role: "assistant", provider, model: "opus", timestamp: Date.now(), usage };
				add.run(id, JSON.stringify({ kind: "pi.assistant", model: [message] }));
			}
			// No answer: nothing of it is counted.
			add.run(3, JSON.stringify({ kind: SuggestionEntry.kind, data: { v: 1, at: 1, groups: [] } }));
			store.close();
			await withUsage(server, await owner(server, context), async (usage, ctx) => {
				await usage.refreshSessions!({}, ctx);
				const stats = await until(usage.sessions!, ({ checkedAt }) => checkedAt !== NO_TIME, within("stats", ctx));
				assert.deepEqual(stats.problems, []);
				assert.deepEqual(stats.ranges[0]?.total, {
					sessions: 1,
					answers: 2,
					tokens: 20,
					cached: 0,
					paid: 2,
					covered: 3,
					unpriced: 0,
				});
			});
		} finally {
			await harness.close(context);
		}
	});
});

describe("the agents' tools", () => {
	/** Turns the preferences on or off, and waits until the session's worker has it. */
	async function enable(harness: TestHarness, on: boolean): Promise<void> {
		// The holding types a thing by no kind: this one is the Usage thing.
		const isOn = ({ ref }: HeldThing) => (ref as unknown as UsageReference).modelPreferences?.value.enabled === on;
		await withUsage(server, await owner(server, context), async (usage, ctx, thing) => {
			await usage.editModelPreferences!({ edit: { kind: "enable", on } }, ctx);
			await harness.held(thing, isOn, context);
		});
	}

	/** What `code` returns in a script of the session's agent, as JSON. */
	async function script(harness: TestHarness, code: string): Promise<unknown> {
		harness.respond([
			fauxAssistantMessage(
				[fauxToolCall("codemode", { code: `return JSON.stringify(await (async () => {${code}})())` })],
				{
					stopReason: "toolUse",
				},
			),
			fauxAssistantMessage([fauxText("Done.")]),
		]);
		assert.equal((await harness.ask("Go", context)).status, "done");
		const result = harness.results().at(-1);
		assert.ok(result !== undefined);
		assert.equal(result.isError, false, result.text);
		return JSON.parse(result.text.slice(result.text.search(/[[{]/u)));
	}

	const NAMES = "return Object.keys(tools).filter((name) => name.startsWith('michalvavra__usage__')).sort();";
	const ALWAYS = ["michalvavra__usage__overview__refresh", "michalvavra__usage__overview__usage"];
	const SUGGEST = "michalvavra__usage__overview__available_models";
	const line = (harness: TestHarness) =>
		/michalvavra__usage__overview: (.*)/u.exec(harness.sections().get("codemode") ?? "")?.[1] ?? "";

	it("suggest models only while the preferences are on, and say so in the namespace's line", async () => {
		const harness = await testHarness(server, { plugins: [USAGE_PLUGIN] }, context);
		try {
			assert.deepEqual(await script(harness, NAMES), ALWAYS);
			assert.match(line(harness), /^Subscription usage of the AI accounts/);
			await enable(harness, true);
			assert.deepEqual(await script(harness, NAMES), [SUGGEST, ...ALWAYS]);
			assert.match(line(harness), /^Check before choosing a model for a subagent/);
			await enable(harness, false);
			assert.deepEqual(await script(harness, NAMES), ALWAYS);
			assert.match(line(harness), /^Subscription usage of the AI accounts/);
		} finally {
			await harness.close(context);
		}
	});

	it("suggest the session's own provider and models, reading old figures again first and young ones not", async () => {
		const harness = await testHarness(server, { plugins: [USAGE_PLUGIN] }, context);
		try {
			await enable(harness, true);
			const code = `return [await tools.${SUGGEST}({ query: "thinking" }), await tools.${SUGGEST}({ query: "thinking" })];`;
			const [answer, again] = (await script(harness, code)) as AvailableModels[];
			assert.deepEqual(answer, again);
			assert.equal(reads, 1);
			const settings = (await harness.host.registry(SessionSettings, context)).value;
			const provider = settings?.known === true ? settings.model?.provider : undefined;
			assert.deepEqual(
				answer?.recommended.map(({ checkedAt: _at, ...model }) => model),
				[
					{
						provider,
						providerName: "Faux",
						model: "faux-thinking",
						name: "faux-thinking",
						limitGroup: "Acme",
						billing: "subscription",
						state: "ok",
						percentLeft: 60,
						limitingWindow: "Acme, 5h",
						reason: "60% left of Acme, 5h",
					},
				],
			);
			assert.deepEqual(answer?.askFirst, []);
		} finally {
			await harness.close(context);
		}
	});

	it("keep a record of each suggestion that only the conversation has, whatever becomes of the plugin", async () => {
		const harness = await testHarness(server, { plugins: [USAGE_PLUGIN] }, context);
		try {
			await enable(harness, true);
			await script(harness, `await tools.${SUGGEST}({ query: "thinking" }); return ["said nothing of it"];`);
			const { durable } = await harness.harness(context);
			const root = await durable.root(context);
			const read = async (conversation: typeof root) =>
				(await conversation.entries({}, 100, undefined, context)).items.filter((entry) =>
					SuggestionEntry.is(entry),
				);
			const [entry, ...more] = await read(root);
			assert.equal(more.length, 0);
			assert.deepEqual(
				Object.keys(entry ?? {}).filter((key) => ["model", "head", "edits"].includes(key)),
				[],
			);
			assert.ok(SuggestionEntry.is(entry));
			const { at, groups, ...rest } = entry.data;
			assert.deepEqual(rest, { v: 1, query: "thinking", lowBelowPercent: 15 });
			assert.ok(at > 0);
			assert.deepEqual(
				groups.map(({ readAt: _readAt, ...group }) => group),
				[
					{
						source: "acme",
						group: "default",
						tier: "use",
						order: 1,
						standing: { state: "ok", left: 60, window: "Acme, 5h" },
						models: ["faux-thinking"],
					},
				],
			);

			// The model never gets it, and what Pi does with a conversation goes on beside it.
			const { messages } = await root.context(context);
			assert.doesNotMatch(JSON.stringify(messages), /lowBelowPercent/);
			const fork = await root.fork(entry.id, { ownership: { kind: "ownerless" } }, context);
			assert.equal((await read(fork)).length, 1, "a fork has it as it has the rest");
			// Longer than what a compaction keeps, so that there is something to compact.
			harness.respond([fauxAssistantMessage([fauxText("word ".repeat(30_000))])]);
			assert.equal((await harness.ask("Say a lot", context)).status, "done");
			harness.respond([fauxAssistantMessage([fauxText("A summary.")]), fauxAssistantMessage([fauxText("Fine.")])]);
			await root.compact(undefined, context);
			await root.waitForIdle(context);
			assert.equal((await harness.ask("Go on", context)).status, "done");
			assert.equal((await read(root)).length, 1);
			const kinds = async (conversation: typeof root) =>
				(await conversation.entries({}, 100, undefined, context)).items.map(({ kind }) => kind);
			assert.ok((await kinds(root)).includes("pi.compaction"), "a compaction took place around it");

			// Nothing registers an entry's kind: a session opens and goes on also with one no plugin here knows.
			const unknown = { kind: "gone.plugin.record", data: { v: 1 } };
			await root.commit((tx) => tx.appendEntry(root.id, unknown), context);
			await harness.restart(context);
			harness.respond([fauxAssistantMessage([fauxText("Still here.")])]);
			assert.equal((await harness.ask("And now?", context)).status, "done");
			const after = await (await harness.harness(context)).durable.root(context);
			assert.ok((await kinds(after)).includes("gone.plugin.record"));
		} finally {
			await harness.close(context);
		}
	});

	it("suggest with what is known when a subscription never answers", async () => {
		// The wait is 10 seconds; the test's own is short. The tool runs in this process.
		const { timeout } = AbortSignal;
		const waits: number[] = [];
		const harness = await testHarness(server, { plugins: [USAGE_PLUGIN] }, context);
		const answered = Promise.withResolvers<SubscriptionReading>();
		try {
			await enable(harness, true);
			mock.method(AbortSignal, "timeout", (ms: number) => {
				waits.push(ms);
				return timeout.call(AbortSignal, ms === 10_000 ? 20 : ms);
			});
			readAcme = () => answered.promise;
			const { recommended } = (await script(harness, `return await tools.${SUGGEST}({});`)) as AvailableModels;
			assert.ok(waits.includes(10_000));
			assert.equal(reads, 1);
			assert.deepEqual(
				recommended.map(({ model, state, checkedAt }) => [model, state, checkedAt]),
				[
					["faux-1", "unknown", NO_TIME],
					["faux-thinking", "unknown", NO_TIME],
				],
			);
			assert.match(recommended[0]?.reason ?? "", /New figures didn't come in time/);
			// The server read on: what comes late is there for the next one who asks.
			answered.resolve({ windows: [LIMIT] });
			await withUsage(server, await owner(server, context), async (usage, ctx) => {
				await until(usage.snapshot!, ({ checkedAt }) => checkedAt !== NO_TIME, within("late figures", ctx));
			});
			assert.equal(reads, 1);
		} finally {
			answered.resolve({ windows: [] });
			mock.restoreAll();
			await harness.close(context);
		}
	});

	it("read a provider never read, answer it as it stands, and refresh all or one alone", async () => {
		const harness = await testHarness(server, { plugins: [USAGE_PLUGIN] }, context);
		try {
			const code = [
				"const { michalvavra__usage__overview__usage: usage } = tools;",
				"const { michalvavra__usage__overview__refresh: refresh } = tools;",
				"return [await refresh({ source: 'other' }), await usage({}), await usage({}),",
				"await refresh({ source: 'acme' }), await refresh({})];",
			].join("\n");
			const [other, first, second, ...refreshed] = (await script(harness, code)) as UsageSnapshotV1[];
			assert.deepEqual(other?.reports, [{ id: "acme", title: "Acme", windows: [], checkedAt: NO_TIME }]);
			assert.deepEqual(second, first);
			for (const answer of [first, ...refreshed])
				assert.deepEqual(
					answer?.reports.map(({ checkedAt: _at, ...report }) => report),
					[{ id: "acme", title: "Acme", plan: "Pro", windows: [LIMIT] }],
				);
			assert.equal(reads, 3, "by the first `usage`, and by each refresh that is about it");
		} finally {
			await harness.close(context);
		}
	});
});
