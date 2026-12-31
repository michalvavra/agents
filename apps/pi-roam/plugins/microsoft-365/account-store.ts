// Each connection's accounts, and which of them has a sign-in: one row each, the sign-in's an opaque token of Secrets,
// never a credential. Both tables are one object's, so what changes an account and its sign-in is one transaction. The
// rule that holds throughout: since the kind's version 4 no sign-in is kept without its account. One found without is from
// before accounts had rows, and `adopt` makes its account, once (`sign-in-move.ts`). Server code only; it checks no caller.

import {
	arr,
	bool,
	eq,
	evolveTable,
	type FacetHost,
	lit,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	ThingId,
	union,
} from "@earendil-works/pi-roam/v1";
import { ACCOUNTS_MAX } from "./own.ts";
import { microsoft365Plugin } from "./plugin.ts";

const AccountAppFields = { email: str(), clientId: str(), tenant: str() };

/** The app an account signs in through, its ID and its directory: a sign-in holds as long as they stay. */
export const AccountApp = obj(AccountAppFields);
export type AccountApp = Static<typeof AccountApp>;

/** An account as it was set up: its app, and the redirect URI it names (`""`: none, so the default one holds). */
export const AccountSetup = obj({ ...AccountAppFields, redirectUri: str() });
export type AccountSetup = Static<typeof AccountSetup>;

const AccountKey = obj({ thing: ThingId, email: str() });
const KeptToken = obj({ thing: ThingId, email: str(), token: str() });
const Gone = obj({ kind: lit("gone") });

/** The accounts and their sign-ins' tokens. A token answered is no row's any more: the caller removes its secret. */
// Its short name is its tables' owner's in every store since version 0.2.0: it stays "sign-ins".
export const AccountStore = microsoft365Plugin.local("sign-ins", {
	version: 3,
	params: {},
	members: {
		accounts: queries(AccountSetup, { ofThing: obj({ thing: ThingId }) }),
		signIns: queries(obj({ email: str(), token: str() }), { ofThing: obj({ thing: ThingId }) }),
		/** Adds an account; `token`: of a sign-in left from before (`""`: none). */
		add: method(
			obj({ thing: ThingId, account: AccountSetup }),
			union([obj({ kind: lit("added"), token: str() }), obj({ kind: lit("exists") }), obj({ kind: lit("full") })]),
		),
		/** Changes what is named of an account; `token`: its sign-in, useless once the app changed (`""`: none is). */
		edit: method(
			obj({ thing: ThingId, email: str(), clientId: opt(str()), tenant: opt(str()), redirectUri: opt(str()) }),
			union([obj({ kind: lit("edited"), changed: bool(), token: str() }), Gone]),
		),
		/** Removes an account with its sign-in, whose token it answers (`""`: none). Safe to repeat. */
		remove: method(AccountKey, str()),
		/** Selects `token` as the sign-in of `app`, answering the one `before` (`""`: none); not once the app changed. */
		select: method(
			obj({ thing: ThingId, app: AccountApp, token: str() }),
			union([obj({ kind: lit("selected"), before: str() }), Gone]),
		),
		/** Forgets an account's sign-in, or only `token` if named; answers it (`""`: none). */
		drop: method(obj({ thing: ThingId, email: str(), token: opt(str()) }), str()),
		/** The sign-ins without an account, of every connection. */
		unadopted: method(obj({}), arr(KeptToken)),
		/** Makes the account of a sign-in without one; not once the sign-in went or its account came. */
		adopt: method(obj({ thing: ThingId, account: AccountSetup, token: str() }), bool()),
		/** Everything of a deleted connection. Safe to repeat. */
		clear: method(obj({ thing: ThingId })),
	},
});

const SignInTable = microsoft365Plugin.table("sign-ins", {
	version: 1,
	columns: { thing: ThingId, email: str(), token: str() },
	key: ["thing", "email"],
});

const AccountTableV1 = microsoft365Plugin.table("accounts", {
	version: 1,
	columns: { thing: ThingId, email: str(), clientId: str(), tenant: str() },
	key: ["thing", "email"],
});

/** Version 2: the redirect URI. An account from before names none, so it follows the default, whatever that becomes. */
const AccountTable = evolveTable(AccountTableV1, (t) => t.add("redirectUri", str({ default: "" })));

/** Serves `AccountStore` on `host`. */
export function serveAccountStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(AccountStore, (_params, self) => {
		const accounts = self.table(AccountTable);
		const signIns = self.table(SignInTable);
		return {
			accounts: self.queries(
				accounts,
				{
					map: ({ email, clientId, tenant, redirectUri }) => ({ email, clientId, tenant, redirectUri }),
					reads: ["email", "clientId", "tenant", "redirectUri"],
				},
				{ ofThing: ({ thing }: { thing: ThingId }) => query(AccountTable).where((row) => eq(row.thing, thing)) },
			),
			signIns: self.queries(
				signIns,
				{ map: ({ email, token }) => ({ email, token }), reads: ["email", "token"] },
				{ ofThing: ({ thing }: { thing: ThingId }) => query(SignInTable).where((row) => eq(row.thing, thing)) },
			),
			add: ({ thing, account }, ctx) =>
				self.tx(async (tx) => {
					const { email } = account;
					let count = 0;
					const ofThing = query(AccountTable).where((row) => eq(row.thing, thing));
					for await (const row of tx.rows(accounts, ofThing)) {
						if (row.email === email) return { kind: "exists" };
						count++;
					}
					if (count >= ACCOUNTS_MAX) return { kind: "full" };
					const left = await tx.get(signIns, { thing, email });
					if (left !== undefined) tx.delete(signIns, { thing, email });
					tx.put(accounts, { thing, ...account });
					return { kind: "added", token: left?.token ?? "" };
				}, ctx),
			edit: ({ thing, email, clientId, tenant, redirectUri }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(accounts, { thing, email });
					if (row === undefined) return { kind: "gone" };
					const next = {
						clientId: clientId ?? row.clientId,
						tenant: tenant ?? row.tenant,
						redirectUri: redirectUri ?? row.redirectUri,
					};
					const isSameApp = next.clientId === row.clientId && next.tenant === row.tenant;
					if (isSameApp && next.redirectUri === row.redirectUri) {
						return { kind: "edited", changed: false, token: "" };
					}
					tx.update(accounts, { thing, email }, next);
					// A sign-in is renewed without the redirect URI: it stays good.
					if (isSameApp) return { kind: "edited", changed: true, token: "" };
					const old = await tx.get(signIns, { thing, email });
					if (old !== undefined) tx.delete(signIns, { thing, email });
					return { kind: "edited", changed: true, token: old?.token ?? "" };
				}, ctx),
			remove: ({ thing, email }, ctx) =>
				self.tx(async (tx) => {
					const old = await tx.get(signIns, { thing, email });
					tx.delete(accounts, { thing, email });
					tx.delete(signIns, { thing, email });
					return old?.token ?? "";
				}, ctx),
			select: ({ thing, app: { email, clientId, tenant }, token }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(accounts, { thing, email });
					if (row?.clientId !== clientId || row.tenant !== tenant) return { kind: "gone" };
					const old = await tx.get(signIns, { thing, email });
					tx.put(signIns, { thing, email, token });
					return { kind: "selected", before: old?.token ?? "" };
				}, ctx),
			drop: ({ thing, email, token }, ctx) =>
				self.tx(async (tx) => {
					const old = await tx.get(signIns, { thing, email });
					if (old === undefined || (token !== undefined && token !== old.token)) return "";
					tx.delete(signIns, { thing, email });
					return old.token;
				}, ctx),
			unadopted: (_args, ctx) =>
				self.tx(async (tx) => {
					const found = [];
					for await (const { thing, email, token } of tx.rows(signIns, query(SignInTable))) {
						if ((await tx.get(accounts, { thing, email })) === undefined) found.push({ thing, email, token });
					}
					return found;
				}, ctx),
			adopt: ({ thing, account, token }, ctx) =>
				self.tx(async (tx) => {
					const { email } = account;
					const kept = await tx.get(signIns, { thing, email });
					if (kept?.token !== token || (await tx.get(accounts, { thing, email })) !== undefined) return false;
					tx.put(accounts, { thing, ...account });
					return true;
				}, ctx),
			clear: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(accounts, (row) => eq(row.thing, thing));
					tx.deleteWhere(signIns, (row) => eq(row.thing, thing));
					return null;
				}, ctx),
		};
	});
}
