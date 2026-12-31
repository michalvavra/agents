// The sign-ins, kept in Pi's Secrets under the connection; `account-store.ts` has each one's opaque token. Gone with the
// account or the connection. Server code only.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type PiRoamPrincipal,
	reportError,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { OneThing, type ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { Secrets, valueUnavailable, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { AccountStore } from "./account-store.ts";
import { Microsoft365Kind } from "./contract.ts";
import { ACCOUNTS_READ_MAX } from "./own.ts";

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
	/** `undefined`: signed out, or its secret can't be read any more. */
	read(email: string): Promise<MicrosoftSignIn | undefined>;
	/** Keeps a new sign-in, in place of the account's last one; throws once its account went or signs in otherwise. */
	keep(signIn: MicrosoftSignIn): Promise<void>;
	/** Puts `next` in place of `before`; whether `before` was still the one kept (not signed out or anew meanwhile). */
	renew(before: MicrosoftSignIn, next: MicrosoftSignIn): Promise<boolean>;
	/** Signs the account out, or only out of the sign-in `ended` if named. */
	remove(email: string, ended?: MicrosoftSignIn): Promise<void>;
};

/**
 * The sign-ins of connection `thing`. Each step runs on the server's own behalf, not its caller's: a renewed sign-in is
 * kept even when the call that needed it was stopped, as Microsoft may take the old one no more.
 */
export function secretSignInStore(host: ServerRuntime["host"], thing: ThingId): SignInStore {
	const run = <T>(work: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => host.root(work, BACKGROUND_CONTEXT);
	/** The account's sign-in with its token. */
	const kept = async (email: string, ctx: Ctx<PiRoamPrincipal>) => {
		const store = await ctx.get(AccountStore, {});
		const { items } = await store.signIns.ofThing.page({ thing }, ACCOUNTS_READ_MAX, ctx);
		const token = items.find((row) => row.email === email)?.token;
		if (token === undefined) return undefined;
		const signIn = await readKeptSignIn(thing, token, ctx);
		return signIn && { token, signIn };
	};
	/** The token of `signIn` while it is still the one kept: each has a refresh token of its own. */
	const tokenOf = async (signIn: MicrosoftSignIn, ctx: Ctx<PiRoamPrincipal>) => {
		const now = await kept(signIn.email, ctx);
		return now?.signIn.refreshToken === signIn.refreshToken ? now.token : undefined;
	};
	return {
		read: (email) => run(async (ctx) => (await kept(email, ctx))?.signIn),
		keep: (signIn) =>
			run(async (ctx) => {
				const secrets = await ctx.get(Secrets, {});
				const { email, clientId, tenant } = signIn;
				const value = encodeSignIn(signIn);
				const token = await secrets.put({ thing, value }, ctx).finally(() => value.fill(0));
				const app = { email, clientId, tenant };
				const answer = await (await ctx.get(AccountStore, {})).select({ thing, app, token }, ctx);
				const useless = answer.kind === "selected" ? answer.before : token;
				if (useless !== "") await secrets.remove({ thing, token: useless }, ctx);
				if (answer.kind === "gone") throw new Error("The account was changed or removed while it signed in.");
			}),
		renew: (before, next) =>
			run(async (ctx) => {
				const token = await tokenOf(before, ctx);
				if (token === undefined) return false;
				const value = encodeSignIn(next);
				try {
					await (await ctx.get(Secrets, {})).replace({ thing, token, value }, ctx);
					return true;
				} catch (error) {
					// Signed out since it was looked up.
					if (valueUnavailable(error)) return false;
					throw error;
				} finally {
					value.fill(0);
				}
			}),
		remove: (email, ended) =>
			run(async (ctx) => {
				const only = ended === undefined ? undefined : await tokenOf(ended, ctx);
				if (ended !== undefined && only === undefined) return;
				const store = await ctx.get(AccountStore, {});
				await removeSignInSecret(thing, await store.drop({ thing, email, token: only }, ctx), ctx);
			}),
	};
}

/** The sign-in kept as `token`; `undefined` when its secret can't be read any more. A failing vault throws. */
async function readKeptSignIn(
	thing: ThingId,
	token: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<MicrosoftSignIn | undefined> {
	try {
		return await withSecret(await ctx.get(Secrets, {}), { thing, token }, decodeSignIn, ctx);
	} catch (error) {
		if (valueUnavailable(error)) return undefined;
		throw error;
	}
}

/** Removes the secret of a sign-in that no account has any more (`""`: there was none). */
export async function removeSignInSecret(thing: ThingId, token: string, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	if (token !== "") await (await ctx.get(Secrets, {})).remove({ thing, token }, ctx);
}

/**
 * Removes the secrets of the seeded connection that no kept sign-in names: what a stop left between an account's change
 * and its secret's end. A failure is reported, never in the way: the next start looks again.
 */
export async function removeLostSecrets(ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	try {
		const { value: thing } = (await ctx.get(OneThing, { kind: Microsoft365Kind.name })).thing;
		if (thing === "") return;
		const store = await ctx.get(AccountStore, {});
		const kept = await store.signIns.ofThing.page({ thing }, ACCOUNTS_READ_MAX, ctx);
		const tokens = kept.items.map(({ token }) => token);
		await (await ctx.get(Secrets, {})).keepOnly({ thing, tokens }, ctx);
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		reportError("microsoft-365: secrets of ended sign-ins stay for now", error, ctx);
	}
}

function encodeSignIn(signIn: MicrosoftSignIn): Uint8Array {
	return new TextEncoder().encode(JSON.stringify(signIn));
}

/** A sign-in out of its secret; `undefined` when it is no JSON of one: damaged, as nothing else writes there. */
function decodeSignIn(bytes: Uint8Array): MicrosoftSignIn | undefined {
	try {
		// `encodeSignIn` wrote it; the fields its renewal is asked with are looked at, so a damaged one is none.
		const signIn = JSON.parse(new TextDecoder().decode(bytes)) as MicrosoftSignIn | null;
		return typeof signIn?.clientId === "string" && typeof signIn.tenant === "string" ? signIn : undefined;
	} catch {
		return undefined;
	}
}
