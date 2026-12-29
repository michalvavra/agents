// Usage on a real server with a scripted provider, and the agents' tools on it. A whole server, as the plugin's files,
// the sign-in to Radius and the tools' worker are other parts of Pi Roam: who may see what, what a failed read leaves,
// what comes back after a restart.

import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	arr,
	BACKGROUND_CONTEXT as context,
	type Ctx,
	defineFacet,
	idOf,
	NO_TIME,
	type PiRoamPrincipal,
	type Reference,
	type Rung,
	ThingsList,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner,
	person,
	refused,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testHarness,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { DEFAULT_SIDEBAR_LIMIT, type SidebarLimit, UsageOverviewKind, UsageReport } from "../contract.ts";
import { usagePlugin } from "../plugin.ts";
import { SavedValue } from "../saved-value.server.ts";
import { type SubscriptionSource, SubscriptionSources, usageLimit } from "../sources.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const LIMIT = usageLimit("Acme", 5, 40);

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
	server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER], facets: [PROVIDER] }, context);
	pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
});
afterEach(() => server?.close(context));

/** Who sets roles in these cases. */
const MAKER = { kind: "plugin", plugin: ids.plugin("acme.maker") } as const;

type UsageReference = Reference<(typeof UsageOverviewKind)["contract"]>;

/** Runs `use` with the Usage thing as `principal` gets it over a link of their own. */
async function withUsage<T>(
	principal: PiRoamPrincipal,
	use: (usage: UsageReference, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	const client = await server.client(principal, context);
	return client.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: pi, kind: UsageOverviewKind.name, from: "" });
		const rows = await until(things.list, ({ rows }) => rows.length > 0, within("the Usage thing", ctx));
		const thing = rows.rows.map((row) => idOf(UsageOverviewKind, row)).find((id) => id !== undefined);
		assert.ok(thing !== undefined);
		return use(await ctx.get(UsageOverviewKind.contract, { workspace: pi, thing }), ctx);
	}, context);
}

/** What the thing gives a new person who is `role` in Pi. */
async function givenTo(role: Rung): Promise<readonly string[]> {
	const principal = await person(server, { name: role, in: [pi], role }, context);
	const members = ["snapshot", "sidebarLimit", "refresh", "setSidebarLimit", "sessions", "refreshSessions"] as const;
	return withUsage(principal, async (usage) => members.filter((name) => usage[name] !== undefined));
}

/** Waits until the figures are on the disk: nobody who refreshes waits for that. */
async function saved(): Promise<void> {
	const { cacheDir } = (await server.host.registry(ServerRuntime, context)).value;
	const file = new SavedValue(join(cacheDir, usagePlugin.name, "subscriptions.json"), arr(UsageReport));
	while ((await file.read()) === undefined) await nextTurn();
}

describe("the Usage thing", () => {
	it("shows subscriptions to Participants, refreshes them for Editors, and shows sessions to Admins only", async () => {
		assert.deepEqual(await givenTo("participant"), ["snapshot", "sidebarLimit"]);
		const editor = ["snapshot", "sidebarLimit", "refresh", "setSidebarLimit"];
		assert.deepEqual(await givenTo("editor"), editor);
		assert.deepEqual(await givenTo("admin"), [...editor, "sessions", "refreshSessions"]);
	});

	it("lists a provider before anyone read it, and reads nothing by itself", async () => {
		await withUsage(await owner(server, context), async (usage, ctx) => {
			const { reports } = await until(usage.snapshot!, () => true, within("the snapshot", ctx));
			assert.deepEqual(reports, [{ id: "acme", title: "Acme", windows: [], checkedAt: NO_TIME }]);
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

describe("the agents' tools", () => {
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
