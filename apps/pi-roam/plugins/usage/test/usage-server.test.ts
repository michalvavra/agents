// Usage on a real server with scripted providers: who may see and change what, what a failed read leaves, and what a
// holder of an earlier version gets. A whole server, as people's roles and the provider are other plugins' parts. All
// cases share it: each has people and a provider of its own. What takes a restart or a session is in
// `usage-server.process.ts`.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { after, before, describe, it, mock } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	constant,
	type Ctx,
	defineFacet,
	type KindName,
	NO_TIME,
	type PiRoamPrincipal,
	type Rung,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	ids,
	owner,
	person,
	refused,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { UNNEEDED_BUILT_INS } from "../../../shared/unneeded-built-ins.ts";
import { DEFAULT_SIDEBAR_LIMIT, UsageOverviewKindV1, type UsageSnapshot } from "../contract.ts";
import { type SubscriptionSource, SubscriptionSources, usageLimit } from "../sources.ts";
import { type HeldModelProvider, keepSuggestion, sessionProviders } from "../usage-agent-tools.ts";
import { PLAN } from "./held-usage.ts";
import { piOf, USAGE_PLUGIN, withUsage } from "./served-usage.ts";

const LIMIT = usageLimit("Acme", 5, 40);
/** The kind of `TEST_MODEL_PROVIDER`'s things: made there, and not exported. */
const FAUX_KIND = "pi.test-model-provider.faux" as KindName;
/** What a report has beside its figures; `covered` once they were read. */
const { covered, ...PLAN_DECLARED } = PLAN;

/** What Acme does when it is read. */
let readAcme: SubscriptionSource["read"] = async () => ({ plan: "Pro", windows: [LIMIT] });
/** The providers read, in order. */
const reads: string[] = [];

const ACME: SubscriptionSource = {
	id: "acme",
	title: "Acme",
	// Not a web page's address: never a link.
	manageUrl: "javascript:alert(1)",
	billing: "subscription",
	providerKind: FAUX_KIND,
	read: (ctx) => {
		reads.push("acme");
		return readAcme(ctx);
	},
};
/** No case reads it. */
const UNREAD: SubscriptionSource = {
	id: "unread",
	title: "Unread",
	billing: "usage",
	limitGroups: [],
	read: async () => {
		reads.push("unread");
		return { windows: [] };
	},
};
const GROUPED: SubscriptionSource = {
	id: "grouped",
	title: "Grouped",
	billing: "subscription",
	read: async () => ({ windows: [{ ...LIMIT, group: "default", modelPrefixes: ["faux"] }] }),
};
const PROVIDER = {
	name: "acme.provider",
	facet: defineFacet((_host, self) => self.contribute(SubscriptionSources, [ACME, UNREAD, GROUPED])),
};

let server: TestServer;
let pi: WorkspaceId;

before(async () => {
	server = await testServer(
		{ plugins: [USAGE_PLUGIN, TEST_MODEL_PROVIDER], facets: [PROVIDER], leaveOut: UNNEEDED_BUILT_INS },
		context,
	);
	pi = await piOf(server);
});
after(() => server?.close(context));

/** What `snapshot` says of `source`. */
const reportOf = ({ reports }: Pick<UsageSnapshot, "reports">, source: SubscriptionSource) =>
	reports.find(({ id }) => id === source.id);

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
	return withUsage(server, principal, async (usage) => members.filter((name) => usage[name] !== undefined));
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
		await withUsage(server, await owner(server, context), async (usage, ctx) => {
			const snapshot = await until(usage.snapshot!, () => true, within("the snapshot", ctx));
			assert.deepEqual(reportOf(snapshot, UNREAD), {
				id: "unread",
				title: "Unread",
				...PLAN_DECLARED,
				billing: "usage",
				windows: [],
				checkedAt: NO_TIME,
			});
		});
		assert.ok(!reads.includes("unread"));
	});

	it("keeps the last good figures of a provider that fails, and waits before a page may try again", async () => {
		await withUsage(server, await owner(server, context), async (usage, ctx) => {
			await usage.refresh!({ source: "acme" }, ctx);
			const read = await until(
				usage.snapshot!,
				(snapshot) => reportOf(snapshot, ACME)?.checkedAt !== NO_TIME,
				within("figures", ctx),
			);
			const good = reportOf(read, ACME);
			assert.ok(good !== undefined);
			assert.deepEqual(
				{ ...good, checkedAt: NO_TIME },
				{
					id: "acme",
					title: "Acme",
					...PLAN_DECLARED,
					providerKind: FAUX_KIND,
					covered,
					plan: "Pro",
					windows: [LIMIT],
					checkedAt: NO_TIME,
				},
			);

			await usage.refresh!({ source: "acme", maxAge: 60_000 }, ctx);
			assert.deepEqual(reads, ["acme"], "young figures stand");

			readAcme = async () => {
				throw new Error("Sign in to Acme again.");
			};
			await usage.refresh!({ source: "acme" }, ctx);
			const failed = await until(
				usage.snapshot!,
				(snapshot) => reportOf(snapshot, ACME)?.error !== undefined,
				within("the failure", ctx),
			);
			assert.deepEqual(reportOf(failed, ACME), { ...good, error: "Sign in to Acme again." });

			await usage.refresh!({ source: "acme", maxAge: 0 }, ctx);
			assert.deepEqual(reads, ["acme", "acme"], "a page's own asking waits a minute");
			await usage.refresh!({ source: "acme" }, ctx);
			assert.deepEqual(reads, ["acme", "acme", "acme"], "a person's Refresh doesn't");
		});
	});

	it("gives a source that declares no limit groups at all its one", async () => {
		await withUsage(server, await owner(server, context), async (usage, ctx) => {
			const { rules } = await until(usage.modelPreferences!, () => true, within("the rules", ctx));
			assert.deepEqual(
				rules.filter(({ source }) => source === "unread").map(({ group, tier }) => [group, tier]),
				[["default", "ask"]],
			);
		});
	});

	it("gives a holder of its first version the figures as that knew them", async () => {
		await withUsage(server, await owner(server, context), async (now, ctx, thing) => {
			await now.refresh!({ source: "grouped" }, ctx);
			const usage = await ctx.get(UsageOverviewKindV1.contract, { workspace: pi, thing });
			const { reports } = await until(
				usage.snapshot!,
				({ reports }) => reports.some(({ id, checkedAt }) => id === "grouped" && checkedAt !== NO_TIME),
				within("figures", ctx),
			);
			assert.deepEqual(
				reports.filter(({ id }) => id === "grouped").map(({ checkedAt: _at, ...report }) => report),
				[{ id: "grouped", title: "Grouped", windows: [LIMIT] }],
			);
		});
	});
});

/** Who sets roles in these cases. */
const MAKER = { kind: "plugin", plugin: ids.plugin("acme.maker") } as const;

describe("the sidebar's limit", () => {
	it("is refused, and stays, once the person may no longer change it", async () => {
		const editor = await person(server, { name: "Ed", in: [pi], role: "editor" }, context);
		const things = await thingsStore(server.host, context);
		await withUsage(server, editor, async (usage, ctx) => {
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
			await refused(choose({ limit: { kind: "mostUsed" } }, ctx), "forbidden");
			assert.deepEqual(usage.sidebarLimit!.value, DEFAULT_SIDEBAR_LIMIT);
		});
	});
});

describe("the agents' tools", () => {
	it("answer as well when the record can't be kept", async () => {
		const reported: string[] = [];
		mock.method(console, "error", (...said: unknown[]) => void reported.push(said.join(" ")));
		let tried = 0;
		const api = {
			conversationId: 1,
			commit: async () => {
				tried += 1;
				throw new Error("disk full");
			},
		};
		await keepSuggestion(api as never, { v: 1, at: 1, lowBelowPercent: 15, groups: [] }, context);
		mock.restoreAll();
		assert.equal(tried, 1);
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
});
