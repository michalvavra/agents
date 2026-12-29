// The sign-ins, kept in Pi's Secrets under the connection: this plugin's table holds each account's opaque token, never
// a credential. Gone with the connection. Server code only.

import {
	arr,
	BACKGROUND_CONTEXT,
	type Ctx,
	eq,
	type FacetHost,
	method,
	obj,
	type PiRoamPrincipal,
	query,
	str,
	ThingId,
} from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { Secrets, valueUnavailable, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { microsoft365Plugin } from "./plugin.ts";

/** An account's sign-in at Microsoft. Its JSON is what Secrets holds: a field renamed here loses every sign-in kept. */
export type MicrosoftSignIn = {
	readonly email: string;
	readonly clientId: string;
	readonly tenant: string;
	readonly scopes: readonly string[];
	readonly accessToken: string;
	readonly refreshToken: string;
	readonly expiresAt: number;
};

/** Where sign-ins are kept; a test keeps its own in memory. */
export type SignInStore = {
	emails(): Promise<readonly string[]>;
	/** `undefined`: signed out, or its secret can't be read any more. */
	read(email: string): Promise<MicrosoftSignIn | undefined>;
	/** Keeps a new sign-in, in place of the account's last one. */
	keep(signIn: MicrosoftSignIn): Promise<void>;
	/** Replaces a kept sign-in with its renewed self; whether it was still kept (not signed out meanwhile). */
	renew(signIn: MicrosoftSignIn): Promise<boolean>;
	remove(email: string): Promise<void>;
};

const AccountRowKey = obj({ thing: ThingId, email: str() });

/** Which secret each account's sign-in is. */
export const SignInRows = microsoft365Plugin.local("sign-ins", {
	version: 1,
	params: {},
	members: {
		list: method(obj({ thing: ThingId }), arr(obj({ email: str(), token: str() }))),
		/** Selects `token` for the account; answers the one before (`""`: none). */
		select: method(obj({ thing: ThingId, email: str(), token: str() }), str()),
		/** Forgets the account's; answers it (`""`: none). */
		drop: method(AccountRowKey, str()),
		clear: method(obj({ thing: ThingId })),
	},
});

const SignInTable = microsoft365Plugin.table("sign-ins", {
	version: 1,
	columns: { thing: ThingId, email: str(), token: str() },
	key: ["thing", "email"],
});

/** Serves `SignInRows` on `host`. */
export function serveSignInRows(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SignInRows, (_params, self) => {
		const rows = self.table(SignInTable);
		return {
			list: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					const found = [];
					for await (const { email, token } of tx.rows(
						rows,
						query(SignInTable).where((row) => eq(row.thing, thing)),
					)) {
						found.push({ email, token });
					}
					return found;
				}, ctx),
			select: ({ thing, email, token }, ctx) =>
				self.tx(async (tx) => {
					const before = await tx.get(rows, { thing, email });
					tx.put(rows, { thing, email, token });
					return before?.token ?? "";
				}, ctx),
			drop: ({ thing, email }, ctx) =>
				self.tx(async (tx) => {
					const before = await tx.get(rows, { thing, email });
					if (before !== undefined) tx.delete(rows, { thing, email });
					return before?.token ?? "";
				}, ctx),
			clear: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(rows, (row) => eq(row.thing, thing));
					return null;
				}, ctx),
		};
	});
}

/**
 * The sign-ins of connection `thing`. Each step runs on the server's own behalf, not its caller's: a renewed sign-in is
 * kept even when the call that needed it was stopped, as Microsoft may take the old one no more.
 */
export function secretSignInStore(host: ServerRuntime["host"], thing: ThingId): SignInStore {
	const run = <T>(work: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => host.root(work, BACKGROUND_CONTEXT);
	const tokenOf = async (email: string, ctx: Ctx<PiRoamPrincipal>) => {
		const listed = await (await ctx.get(SignInRows, {})).list({ thing }, ctx);
		return listed.find((row) => row.email === email)?.token;
	};
	return {
		emails: () =>
			run(async (ctx) => (await (await ctx.get(SignInRows, {})).list({ thing }, ctx)).map(({ email }) => email)),
		read: (email) =>
			run(async (ctx) => {
				const token = await tokenOf(email, ctx);
				if (token === undefined) return undefined;
				try {
					return await withSecret(await ctx.get(Secrets, {}), { thing, token }, decodeSignIn, ctx);
				} catch (error) {
					if (valueUnavailable(error)) return undefined;
					throw error;
				}
			}),
		keep: (signIn) =>
			run(async (ctx) => {
				const secrets = await ctx.get(Secrets, {});
				// Zeroed once put: no copy of the tokens is left in memory.
				const value = encodeSignIn(signIn);
				const token = await secrets.put({ thing, value }, ctx).finally(() => value.fill(0));
				const before = await (await ctx.get(SignInRows, {})).select({ thing, email: signIn.email, token }, ctx);
				if (before !== "") await secrets.remove({ thing, token: before }, ctx);
			}),
		renew: (signIn) =>
			run(async (ctx) => {
				const token = await tokenOf(signIn.email, ctx);
				if (token === undefined) return false;
				const value = encodeSignIn(signIn);
				await (await ctx.get(Secrets, {})).replace({ thing, token, value }, ctx).finally(() => value.fill(0));
				return true;
			}),
		remove: (email) =>
			run(async (ctx) => {
				const token = await (await ctx.get(SignInRows, {})).drop({ thing, email }, ctx);
				if (token !== "") await (await ctx.get(Secrets, {})).remove({ thing, token }, ctx);
			}),
	};
}

function encodeSignIn(signIn: MicrosoftSignIn): Uint8Array {
	return new TextEncoder().encode(JSON.stringify(signIn));
}

/** A sign-in out of its secret, trusted as the JSON `encodeSignIn` wrote: nothing else writes one. */
function decodeSignIn(bytes: Uint8Array): MicrosoftSignIn {
	return JSON.parse(new TextDecoder().decode(bytes)) as MicrosoftSignIn;
}
