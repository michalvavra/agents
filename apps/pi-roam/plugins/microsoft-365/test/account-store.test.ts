// A store of version 0.4 opened by this version: its accounts table is of version 1, and a sign-in of version 0.3 is
// left in it without an account. Only the tables matter, so a bare host on a database file runs them, no server.

import "../../../shared/test-home.ts";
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
import { createConnectionAccounts } from "../connection-accounts.ts";
import { Microsoft365Kind } from "../contract.ts";
import { microsoft365Plugin } from "../plugin.ts";

const CONNECTION = ids.thing("m1", Microsoft365Kind);
const ANN = { email: "ann@example.com", clientId: "client", tenant: "example.com" };
const LEO = { email: "leo@example.com", clientId: "client", tenant: "common", redirectUri: "" };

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
	version: 1,
	params: {},
	members: { write: method(obj({})) },
});
const oldFacet = defineFacet((host) => {
	host.serve(OldStore, (_params, self) => {
		const accounts = self.table(OldAccounts);
		const signIns = self.table(OldSignIns);
		return {
			write: (_args, ctx) =>
				self.tx(async (tx) => {
					tx.put(accounts, { thing: CONNECTION, ...ANN });
					tx.put(signIns, { thing: CONNECTION, email: ANN.email, token: "of-ann" });
					tx.put(signIns, { thing: CONNECTION, email: LEO.email, token: "of-leo" });
					return null;
				}, ctx),
		};
	});
});

it("keeps an account signed in, with no redirect URI of its own, and counts a sign-in without one for nothing", async () => {
	const folder = await mkdtemp(join(tmpdir(), "microsoft-365-accounts-"));
	try {
		const path = join(folder, "store.db");
		await onStore(path, oldFacet, async (host) => {
			await (await host.get(OldStore, {}, context)).write({}, context);
		});
		await onStore(path, defineFacet(serveAccountStore), async (host) => {
			const store = await host.get(AccountStore, {}, context);
			const accounts = await store.accounts.ofThing.page({ thing: CONNECTION }, 10, context);
			assert.deepEqual(accounts.items, [{ ...ANN, redirectUri: "" }]);
			const { listAccounts } = createConnectionAccounts(host, CONNECTION, { cancelSignIn: async () => {} });
			const ann = { email: ANN.email, signedIn: true };
			assert.deepEqual(await listAccounts(), { accounts: [ann] });
			const added = await store.add({ thing: CONNECTION, account: LEO }, context);
			assert.deepEqual(added, { kind: "added", token: "of-leo" });
			assert.deepEqual(await listAccounts(), { accounts: [ann, { email: LEO.email, signedIn: false }] });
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
