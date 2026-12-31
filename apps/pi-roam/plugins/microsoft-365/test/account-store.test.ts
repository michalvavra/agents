// The update from version 0.4, on a store that wrote its accounts table at version 1: opened again by this version's
// own store. Only the tables matter, so a bare host on a database file runs them, no server.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	type Facet,
	type Host,
	method,
	obj,
	openStore,
	type PiRoamPrincipal,
	Server,
	sqliteBackend,
	str,
	ThingId,
} from "@earendil-works/pi-roam/v1";
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { AccountStore, serveAccountStore } from "../account-store.ts";
import { Microsoft365Kind } from "../contract.ts";
import { microsoft365Plugin } from "../plugin.ts";

const CONNECTION = ids.thing("m1", Microsoft365Kind);
const ANN = { email: "ann@example.com", clientId: "client", tenant: "example.com" };

// Both tables as version 0.4 declared them (0c9b1cb), under its store's name. Never changed.
const OldAccounts = microsoft365Plugin.table("accounts", {
	version: 1,
	columns: { thing: ThingId, email: str(), clientId: str(), tenant: str() },
	key: ["thing", "email"],
});
const OldSignIns = microsoft365Plugin.table("sign-ins", {
	version: 1,
	columns: { thing: ThingId, email: str(), token: str() },
	key: ["thing", "email"],
});
const OldStore = microsoft365Plugin.local("sign-ins", {
	version: 2,
	params: {},
	members: { signedIn: method(obj({ email: str(), clientId: str(), tenant: str(), token: str() })) },
});
const oldFacet = defineFacet((host) => {
	host.serve(OldStore, (_params, self) => {
		const accounts = self.table(OldAccounts);
		const signIns = self.table(OldSignIns);
		return {
			signedIn: ({ token, ...app }, ctx) =>
				self.tx(async (tx) => {
					tx.put(accounts, { thing: CONNECTION, ...app });
					tx.put(signIns, { thing: CONNECTION, email: app.email, token });
					return null;
				}, ctx),
		};
	});
});

it("gives an account of version 0.4 no redirect URI of its own, and leaves it signed in", async () => {
	const folder = await mkdtemp(join(tmpdir(), "microsoft-365-accounts-"));
	try {
		const path = join(folder, "store.db");
		await onStore(path, oldFacet, async (host) => {
			await (await host.get(OldStore, {}, context)).signedIn({ ...ANN, token: "kept" }, context);
		});
		await onStore(path, defineFacet(serveAccountStore), async (host) => {
			const store = await host.get(AccountStore, {}, context);
			const accounts = await store.accounts.ofThing.page({ thing: CONNECTION }, 10, context);
			assert.deepEqual(accounts.items, [{ ...ANN, redirectUri: "" }]);
			const signIns = await store.signIns.ofThing.page({ thing: CONNECTION }, 10, context);
			assert.deepEqual(signIns.items, [{ email: ANN.email, token: "kept" }]);
		});
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
});

/** Runs `work` on a host with `facet` on the store file at `path`, closed after it. */
async function onStore(
	path: string,
	facet: Facet<PiRoamPrincipal>,
	work: (host: Host<PiRoamPrincipal>) => Promise<void>,
): Promise<void> {
	const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
	const host = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		store,
		onError: (error) => assert.fail(error.kind),
	});
	try {
		await host.load([{ name: "microsoft-365", facet }], context);
		await work(host);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}
