// Usage on a real server with a scripted provider, and the agents' tools on it. A whole server, as the plugin's files,
// the sign-in to Radius and the tools' worker are other parts of Pi Roam: who may see what, what a failed read leaves,
// what comes back after a restart.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	arr,
	BACKGROUND_CONTEXT as context,
	constant,
	type Ctx,
	defineFacet,
	epochNow,
	idOf,
	type KindName,
	NO_TIME,
	type PiRoamPrincipal,
	type Reference,
	type Rung,
	ThingsList,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner,
	person,
	refused,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	thingsStore,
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
	type UsageOverviewId,
	UsageOverviewKind,
	UsageOverviewKindV1,
	type UsageSnapshotV1,
} from "../contract.ts";
import { usagePlugin } from "../plugin.ts";
import { SavedValue } from "../saved-value.server.ts";
import { type SubscriptionReading, type SubscriptionSource, SubscriptionSources, usageLimit } from "../sources.ts";
import { SuggestionEntry } from "../suggestion-record.ts";
import { type HeldModelProvider, keepSuggestion, sessionProviders } from "../usage-agent-tools.ts";
import { PLAN } from "./held-usage.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const LIMIT = usageLimit("Acme", 5, 40);
/** The kind of `TEST_MODEL_PROVIDER`'s things: made there, and not exported. */
const FAUX_KIND = "pi.test-model-provider.faux" as KindName;
/** What a report of `ACME` has beside its figures; `covered` once they were read. */
const { covered, ...PLAN_DECLARED } = PLAN;
const DECLARED = { ...PLAN_DECLARED, providerKind: FAUX_KIND };

let server: TestServer;
let pi: WorkspaceId;
/** What the provider does when it is read, and how often it was. */
let readAcme: SubscriptionSource["read"];
let reads: number;

const ACME: SubscriptionSource = {
	id: "acme",
	title: "Acme",
	// Not a web page's address: never a link.
	manageUrl: "javascript:alert(1)",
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
		{ plugins: [ROOT, TEST_MODEL_PROVIDER], facets: [PROVIDER], leaveOut: UNNEEDED_BUILT_INS },
		context,
	);
	pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
});
afterEach(() => server?.close(context));

/** Who sets roles in these cases. */
const MAKER = { kind: "plugin", plugin: ids.plugin("acme.maker") } as const;

type UsageReference = Reference<(typeof UsageOverviewKind)["contract"]>;

/** Runs `use` with the Usage thing as `principal` gets it over a link of their own. */
async function withUsage<T>(
	principal: PiRoamPrincipal,
	use: (usage: UsageReference, ctx: Ctx<PiRoamPrincipal>, thing: UsageOverviewId) => Promise<T>,
): Promise<T> {
	const client = await server.client(principal, context);
	return client.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: pi, kind: UsageOverviewKind.name, from: "" });
		const rows = await until(things.list, ({ rows }) => rows.length > 0, within("the Usage thing", ctx));
		const thing = rows.rows.map((row) => idOf(UsageOverviewKind, row)).find((id) => id !== undefined);
		assert.ok(thing !== undefined);
		return use(await ctx.get(UsageOverviewKind.contract, { workspace: pi, thing }), ctx, thing);
	}, context);
}

/** What the thing gives a new person who is `role` in Pi. */
async function givenTo(role: Rung): Promise<readonly string[]> {
	const principal = await person(server, { name: role, in: [pi], role }, context);
	const members = [
		"snapshot",
		"sidebarLimit",
		"modelPreferences",
		"refresh",
		"setSidebarLimit",
		"sessions",
		"refreshSessions",
		"editModelPreferences",
	] as const;
	return withUsage(principal, async (usage) => members.filter((name) => usage[name] !== undefined));
}

/** Waits until the figures are on the disk: nobody who refreshes waits for that. */
async function saved(): Promise<void> {
	const { cacheDir } = (await server.host.registry(ServerRuntime, context)).value;
	const file = new SavedValue(join(cacheDir, usagePlugin.name, "subscriptions.json"), arr(KeptReport));
	while ((await file.read()) === undefined) await nextTurn();
}

describe("the Usage thing", () => {
	it("shows subscriptions and preferences to Participants, refreshes for Editors, and gives the rest to Admins", async () => {
		const participant = ["snapshot", "sidebarLimit", "modelPreferences"];
		assert.deepEqual(await givenTo("participant"), participant);
		const editor = [...participant, "refresh", "setSidebarLimit"];
		assert.deepEqual(await givenTo("editor"), editor);
		assert.deepEqual(await givenTo("admin"), [...editor, "sessions", "refreshSessions", "editModelPreferences"]);
	});

	it("lists a provider before anyone read it, and reads nothing by itself", async () => {
		await withUsage(await owner(server, context), async (usage, ctx) => {
			const { reports } = await until(usage.snapshot!, () => true, within("the snapshot", ctx));
			assert.deepEqual(reports, [{ id: "acme", title: "Acme", ...DECLARED, windows: [], checkedAt: NO_TIME }]);
		});
		assert.equal(reads, 0);
	});

	it("keeps the last good figures of a provider that fails, and waits before a page may try again", async () => {
		await withUsage(await owner(server, context), async (usage, ctx) => {
			await usage.refresh!({}, ctx);
			const read = await until(usage.snapshot!, ({ checkedAt }) => checkedAt !== NO_TIME, within("figures", ctx));
			const [good] = read.reports;
			assert.ok(good !== undefined);
			assert.deepEqual(
				{ ...good, checkedAt: NO_TIME },
				{
					id: "acme",
					title: "Acme",
					...DECLARED,
					covered,
					plan: "Pro",
					windows: [LIMIT],
					checkedAt: NO_TIME,
				},
			);

			await usage.refresh!({ maxAge: 60_000 }, ctx);
			assert.equal(reads, 1, "young figures stand");

			readAcme = async () => {
				throw new Error("Sign in to Acme again.");
			};
			await usage.refresh!({ source: "acme" }, ctx);
			const failed = await until(
				usage.snapshot!,
				({ reports }) => reports[0]?.error !== undefined,
				within("the failure", ctx),
			);
			assert.deepEqual(failed.reports, [{ ...good, error: "Sign in to Acme again." }]);

			await usage.refresh!({ maxAge: 0 }, ctx);
			assert.equal(reads, 2, "a page's own asking waits a minute");
			await usage.refresh!({}, ctx);
			assert.equal(reads, 3, "a person's Refresh doesn't");
		});
	});

	it("has its last figures again after a restart, without reading", async () => {
		const before = await withUsage(await owner(server, context), async (usage, ctx) => {
			await usage.refresh!({}, ctx);
			return until(usage.snapshot!, ({ checkedAt }) => checkedAt !== NO_TIME, within("figures", ctx));
		});
		await saved();
		server = await server.restart(context);
		await withUsage(await owner(server, context), async (usage, ctx) => {
			const after = await until(usage.snapshot!, ({ checkedAt }) => checkedAt !== NO_TIME, within("figures", ctx));
			assert.deepEqual(after, before);
		});
		assert.equal(reads, 1);
	});

	it("still has the figures an earlier version of the plugin kept", async () => {
		const { cacheDir } = (await server.host.registry(ServerRuntime, context)).value;
		const old = { id: "acme", title: "Acme", plan: "Old", windows: [LIMIT], checkedAt: epochNow() };
		await mkdir(join(cacheDir, usagePlugin.name), { recursive: true });
		await writeFile(join(cacheDir, usagePlugin.name, "subscriptions.json"), JSON.stringify([old]));
		server = await server.restart(context);
		await withUsage(await owner(server, context), async (usage, ctx) => {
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

	it("gives a source that declares no limit groups at all its one", async () => {
		await server.close(context);
		const facet = defineFacet((_host, self) =>
			self.contribute(SubscriptionSources, [{ ...ACME, billing: "usage", limitGroups: [] }]),
		);
		const facets = [{ name: "acme.provider", facet }];
		server = await testServer(
			{ plugins: [ROOT, TEST_MODEL_PROVIDER], facets, leaveOut: UNNEEDED_BUILT_INS },
			context,
		);
		pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		await withUsage(await owner(server, context), async (usage, ctx) => {
			const { rules } = await until(usage.modelPreferences!, () => true, within("the rules", ctx));
			assert.deepEqual(
				rules.map(({ source, group, tier }) => [source, group, tier]),
				[["acme", "default", "ask"]],
			);
		});
	});

	it("gives a holder of its first version the figures as that knew them", async () => {
		readAcme = async () => ({ windows: [{ ...LIMIT, group: "default", modelPrefixes: ["faux"] }] });
		await withUsage(await owner(server, context), async (now, ctx, thing) => {
			await now.refresh!({}, ctx);
			const usage = await ctx.get(UsageOverviewKindV1.contract, { workspace: pi, thing });
			const { reports } = await until(
				usage.snapshot!,
				({ checkedAt }) => checkedAt !== NO_TIME,
				within("figures", ctx),
			);
			assert.deepEqual(
				reports.map(({ checkedAt: _at, ...report }) => report),
				[{ id: "acme", title: "Acme", windows: [LIMIT] }],
			);
		});
	});
});

describe("the sessions' stats", () => {
	it("count what a subscription covers apart from what was paid", async () => {
		// The harness makes a real session; the store beside the server's data is this case's own, with two answers.
		const harness = await testHarness(server, { plugins: [ROOT] }, context);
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
			await withUsage(await owner(server, context), async (usage, ctx) => {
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

describe("the sidebar's limit", () => {
	const CHOSEN: SidebarLimit = { kind: "limit", source: "gone", name: "Nobody's", period: "5h" };

	it("is Claude's week until chosen, then the choice for everyone, reported or not, also after a restart", async () => {
		const editor = await person(server, { name: "Ed", in: [pi], role: "editor" }, context);
		await withUsage(editor, async (usage, ctx) => {
			const first = await until(usage.sidebarLimit!, () => true, within("the default", ctx));
			assert.deepEqual(first, DEFAULT_SIDEBAR_LIMIT);
			await usage.setSidebarLimit!({ limit: CHOSEN }, ctx);
		});
		server = await server.restart(context);
		const reader = await person(server, { name: "Rae", in: [pi], role: "participant" }, context);
		await withUsage(reader, async (usage, ctx) => {
			assert.deepEqual(await until(usage.sidebarLimit!, () => true, within("the choice", ctx)), CHOSEN);
		});
	});

	it("is refused, and stays, once the person may no longer change it", async () => {
		const editor = await person(server, { name: "Ed", in: [pi], role: "editor" }, context);
		const things = await thingsStore(server.host, context);
		await withUsage(editor, async (usage, ctx) => {
			const choose = usage.setSidebarLimit!;
			await until(usage.sidebarLimit!, () => true, within("the default", ctx));
			await things.setRole(
				{
					workspace: pi,
					party: { kind: "person", person: editor.person },
					role: "participant",
					source: MAKER,
					by: MAKER,
				},
				context,
			);
			await until(usage.state, () => usage.setSidebarLimit === undefined, within("the lost right", ctx));
			await refused(choose({ limit: CHOSEN }, ctx), "forbidden");
			assert.deepEqual(usage.sidebarLimit!.value, DEFAULT_SIDEBAR_LIMIT);
		});
	});
});

describe("the model preferences", () => {
	const RULE = { source: "acme", group: "default", name: "Acme", onlySelected: false, families: [], models: [] };

	it("are off with every source in its place, then as an admin leaves them, also after a restart", async () => {
		const admin = await person(server, { name: "Ada", in: [pi], role: "admin" }, context);
		await withUsage(admin, async (usage, ctx) => {
			const first = await until(usage.modelPreferences!, () => true, within("the default", ctx));
			assert.deepEqual(first, { enabled: false, rules: [{ ...RULE, tier: "use" }] });
			const edits: readonly PreferenceEdit[] = [
				{ kind: "enable", on: true },
				{ kind: "move", source: "acme", group: "default", tier: "avoid", before: null },
				{ kind: "family", source: "acme", group: "default", family: "faux", on: true },
				{ kind: "enable", on: false },
			];
			for (const edit of edits) await usage.editModelPreferences!({ edit }, ctx);
		});
		server = await server.restart(context);
		const reader = await person(server, { name: "Rae", in: [pi], role: "participant" }, context);
		await withUsage(reader, async (usage, ctx) => {
			assert.deepEqual(await until(usage.modelPreferences!, () => true, within("the rules", ctx)), {
				enabled: false,
				rules: [{ ...RULE, tier: "avoid", families: ["faux"] }],
			});
		});
	});
});

describe("the agents' tools", () => {
	/** Turns the preferences on or off, and waits until the session's worker has it. */
	async function enable(harness: TestHarness, on: boolean): Promise<void> {
		// The holding types a thing by no kind: this one is the Usage thing.
		const isOn = ({ ref }: HeldThing) => (ref as unknown as UsageReference).modelPreferences?.value.enabled === on;
		await withUsage(await owner(server, context), async (usage, ctx, thing) => {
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
		const harness = await testHarness(server, { plugins: [ROOT] }, context);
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
		const harness = await testHarness(server, { plugins: [ROOT] }, context);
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
		const harness = await testHarness(server, { plugins: [ROOT] }, context);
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

	it("answer as well when the record can't be kept", async () => {
		const reported: string[] = [];
		mock.method(console, "error", (...said: unknown[]) => void reported.push(said.join(" ")));
		const input = { groups: [] as string[] };
		const api = {
			conversationId: 1,
			commit: async () => {
				input.groups.push("tried");
				throw new Error("disk full");
			},
		};
		await keepSuggestion(api as never, { v: 1, at: 1, lowBelowPercent: 15, groups: [] }, context);
		mock.restoreAll();
		assert.deepEqual(input.groups, ["tried"]);
	});

	it("suggest with what is known when a subscription never answers", async () => {
		// The wait is 10 seconds; the test's own is short. The tool runs in this process.
		const { timeout } = AbortSignal;
		const waits: number[] = [];
		const harness = await testHarness(server, { plugins: [ROOT] }, context);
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
			await withUsage(await owner(server, context), async (usage, ctx) => {
				await until(usage.snapshot!, ({ checkedAt }) => checkedAt !== NO_TIME, within("late figures", ctx));
			});
			assert.equal(reads, 1);
		} finally {
			answered.resolve({ windows: [] });
			mock.restoreAll();
			await harness.close(context);
		}
	});

	it("know a model provider that comes while the list of models is waited for", async () => {
		// The brands are made here: ids of this test's own.
		const row = { provider: "late" as ProviderId, name: "Late", providerName: "Late", models: [] };
		const thing = {
			thing: row.provider,
			kind: FAUX_KIND,
			depth: 0,
			ref: { info: { value: { status: "signedIn" } } },
		};
		let held: unknown[] = [];
		const list = async () => {
			held = [thing];
			return [row];
		};
		// All that is read of a session's models and of a held provider: no server lets one come at that moment.
		const ctx = { get: async () => ({ list, complete: constant(true) }) } as unknown as Ctx<PiRoamPrincipal>;
		const found = await sessionProviders(ids.session("s1"), () => held as HeldModelProvider[], ctx);
		assert.deepEqual(
			found.map(({ name, signedIn }) => [name, signedIn]),
			[["Late", true]],
		);
	});

	it("give the figures as before, and refresh one subscription alone when asked to", async () => {
		const harness = await testHarness(server, { plugins: [ROOT] }, context);
		try {
			const code = [
				"const other = await tools.michalvavra__usage__overview__refresh({ source: 'other' });",
				"const acme = await tools.michalvavra__usage__overview__refresh({ source: 'acme' });",
				"return [other, acme];",
			].join("\n");
			const [other, acme] = (await script(harness, code)) as UsageSnapshotV1[];
			assert.equal(reads, 1, "asking for another reads nothing of this one, though it was never read");
			assert.deepEqual(other?.reports, [{ id: "acme", title: "Acme", windows: [], checkedAt: NO_TIME }]);
			assert.deepEqual(
				acme?.reports.map(({ checkedAt: _at, ...report }) => report),
				[{ id: "acme", title: "Acme", plan: "Pro", windows: [LIMIT] }],
			);
		} finally {
			await harness.close(context);
		}
	});

	it("read a provider never read, answer it as it stands, and read it again on refresh", async () => {
		const harness = await testHarness(server, { plugins: [ROOT] }, context);
		try {
			const code = [
				"const first = await tools.michalvavra__usage__overview__usage({});",
				"const second = await tools.michalvavra__usage__overview__usage({});",
				"const fresh = await tools.michalvavra__usage__overview__refresh({});",
				"return [first, second, fresh].map(({ reports }) => reports.map(({ id, plan }) => id + ' ' + plan));",
			].join("\n");
			harness.respond([
				fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("Read.")]),
			]);
			assert.equal((await harness.ask("How much is used?", context)).status, "done");
			const [result] = harness.results();
			assert.ok(result !== undefined);
			assert.equal(result.isError, false, result.text);
			assert.deepEqual(JSON.parse(result.text.slice(result.text.indexOf("["))), [
				["acme Pro"],
				["acme Pro"],
				["acme Pro"],
			]);
			assert.equal(reads, 2);
		} finally {
			await harness.close(context);
		}
	});
});
