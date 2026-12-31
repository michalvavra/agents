// What the move does while the vault fails, and that calls wait for it: moments no real server can be stopped in, so the
// stores are stand-ins. The move on real stores is in `sign-in-move.test.ts`.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Ctx, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type AccountSetup, AccountStore } from "../account-store.ts";
import { createConnectionAccounts } from "../connection-accounts.ts";
import { Microsoft365Kind } from "../contract.ts";
import { moveKeptSignIns } from "../sign-in-move.ts";

const CONNECTION = ids.thing("m1", Microsoft365Kind);

function accountOf(name: string): AccountSetup {
	return { email: `${name}@example.com`, clientId: "client", tenant: "common", redirectUri: "" };
}

/** A call's context whose account store is `store` and whose Secrets are `secrets`. */
function standInContext(store: object, secrets: object = {}) {
	const get = async (type: unknown) => (type === AccountStore ? store : secrets);
	// All the code under test reads of a context.
	return { get } as unknown as Ctx<PiRoamPrincipal>;
}

describe("moveKeptSignIns", () => {
	it("moves the others while the vault fails for one, and asks for another try", async () => {
		const names = ["ann", "bob", "eva"];
		const adopted: unknown[] = [];
		const store = {
			unadopted: async () => names.map((name) => ({ thing: CONNECTION, email: accountOf(name).email, token: name })),
			adopt: async (args: object) => void adopted.push(args),
		};
		const failure = new Error("the vault failed");
		const secrets = {
			get: async ({ token }: { readonly token: string }) => {
				if (token === "bob") throw failure;
				return new TextEncoder().encode(JSON.stringify(accountOf(token)));
			},
		};
		await assert.rejects(moveKeptSignIns(standInContext(store, secrets)), (error: unknown) => {
			assert.ok(error instanceof AggregateError);
			assert.deepEqual(error.errors, [failure]);
			return true;
		});
		assert.deepEqual(
			adopted,
			["ann", "eva"].map((name) => ({ thing: CONNECTION, account: accountOf(name), token: name })),
		);
	});
});

describe("createConnectionAccounts", () => {
	it("answers no call before the accounts moved", async () => {
		const moved = Promise.withResolvers<void>();
		let reads = 0;
		const page = async () => {
			reads++;
			return { items: [accountOf("ann")] };
		};
		const ctx = standInContext({ accounts: { ofThing: { page } }, signIns: { ofThing: { page } } });
		const host = { root: (work: (given: typeof ctx) => unknown) => work(ctx) };
		const accounts = createConnectionAccounts(
			// Of the server's host it uses only `root`.
			host as unknown as Parameters<typeof createConnectionAccounts>[0],
			CONNECTION,
			{ cancelSignIn: async () => {} },
			moved.promise,
		);
		const listed = accounts.listAccounts();
		await new Promise((done) => setImmediate(done));
		assert.equal(reads, 0);
		moved.resolve();
		assert.deepEqual(await listed, { accounts: [{ email: "ann@example.com", signedIn: true }] });
	});
});
