// TypeSafe on a real server: there while a provider of it is signed in, with a sentence in place of its credit, and
// nothing asked of TypeSafe for it. The key is made up, and this process reaches no network.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, mock } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	bool,
	defineFacet,
	idOf,
	NO_TIME,
	plugin,
	ThingsList,
	until,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { owner, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { UNNEEDED_BUILT_INS } from "../../../shared/unneeded-built-ins.ts";
import { UsageOverviewKind } from "../contract.ts";
import { followTypesafeSignIn, TYPESAFE_SOURCE, type WatchSignIn } from "../typesafe-source.server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/**
 * A server whose Pi has the TypeSafe provider its own `models.json` names, with a made-up key. Not a sign-in: that would
 * put a key into the keychain of whoever runs the tests.
 */
async function serverWithTypesafe(options: Partial<Parameters<typeof testServer>[0]> = {}) {
	const folder = await mkdtemp(join(tmpdir(), "usage typesafe-"));
	const dataDir = join(folder, "data");
	await mkdir(dataDir, { mode: 0o700 });
	const models = join(dataDir, "models.json");
	await writeFile(models, JSON.stringify({ providers: { typesafe: { apiKey: "made-up-key" } } }), { mode: 0o600 });
	const server = await testServer({ plugins: [ROOT], leaveOut: UNNEEDED_BUILT_INS, ...options, dataDir }, context);
	return {
		server,
		models,
		close: async () => {
			await server.close(context);
			await rm(folder, { recursive: true, force: true });
		},
	};
}

it("shows TypeSafe while it is signed in, saying that its credit isn't reported", async () => {
	const asked: string[] = [];
	const { fetch } = globalThis;
	mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
		const url = new URL(input instanceof Request ? input.url : input);
		if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return fetch(input, init);
		asked.push(url.href);
		throw new Error("no network in this test");
	});
	const { server, models, close } = await serverWithTypesafe();
	try {
		const person = await owner(server, context);
		const client = await server.client(person, context);
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		await client.root(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: pi, kind: UsageOverviewKind.name, from: "" });
			const listed = await until(things.list, ({ rows }) => rows.length > 0, within("the Usage thing", ctx));
			const overview = listed.rows.map((row) => idOf(UsageOverviewKind, row)).find((id) => id !== undefined)!;
			const usage = await ctx.get(UsageOverviewKind.contract, { workspace: pi, thing: overview });

			await until(usage.snapshot!, ({ reports }) => reports.length > 0, within("TypeSafe", ctx));
			await usage.refresh!({}, ctx);
			const { reports } = await until(
				usage.snapshot!,
				({ checkedAt }) => checkedAt !== NO_TIME,
				within("its note", ctx),
			);
			assert.deepEqual(
				reports.map(({ checkedAt: _at, ...report }) => report),
				[
					{
						id: "typesafe",
						title: "TypeSafe",
						manageUrl: "https://console.typesafe.ai/settings/billing",
						billing: "usage",
						limitGroups: [],
						windows: [],
						note: "TypeSafe doesn't report how much credit is left. Its own page shows it.",
						covered: true,
					},
				],
			);
			assert.deepEqual(usage.modelPreferences!.value.rules, [], "it has no chat models to prefer");

			await writeFile(models, JSON.stringify({ providers: {} }), { mode: 0o600 });
			await until(usage.snapshot!, ({ reports }) => reports.length === 0, within("no TypeSafe", ctx));
			assert.deepEqual(
				asked.filter((url) => url.includes("typesafe")),
				[],
			);
		}, context);
	} finally {
		await close();
		mock.restoreAll();
	}
});

it("has no figure to offer, and no chat models", async () => {
	assert.equal(TYPESAFE_SOURCE.hasChatModels, false);
	const { windows, credit } = await TYPESAFE_SOURCE.read(context);
	assert.deepEqual([windows, credit], [[], undefined]);
});

it("follows the sign-in anew where a watch of it couldn't start, or ended", async () => {
	const follower = plugin("acme.follower");
	const Follower = follower.local("follower", { version: 1, params: {}, members: { isSignedIn: bool() } });
	const ends: (() => void)[] = [];
	let opened = 0;
	/** Fails first, as while the providers' plugin is applied; then each watch lasts until the test ends it. */
	const watchSignIn: WatchSignIn = async () => {
		opened += 1;
		if (opened === 1) throw new Error("not there for a moment");
		const { promise, resolve } = Promise.withResolvers<never>();
		// What a watch ends with is not looked at.
		ends.push(() => resolve(undefined as never));
		return { value: { status: opened === 2 ? "signedIn" : "signInAgain" }, start: () => {}, closed: promise };
	};
	const facet = defineFacet((host) =>
		host.serve(Follower, (_params, self) => ({
			isSignedIn: self.derive([followTypesafeSignIn(self, watchSignIn)], ([now]) => now),
		})),
	);
	const { server, close } = await serverWithTypesafe({ facets: [{ name: "acme.follower", facet }] });
	try {
		await server.host.root(async (ctx) => {
			const { isSignedIn } = await ctx.get(Follower, {});
			await until(isSignedIn, (now) => now, within("the second try", ctx));
			assert.equal(opened, 2);
			ends[0]?.();
			await until(isSignedIn, (now) => !now, within("the ended watch", ctx));
			while (opened < 3) await nextTurn();
		}, context);
	} finally {
		await close();
	}
});
