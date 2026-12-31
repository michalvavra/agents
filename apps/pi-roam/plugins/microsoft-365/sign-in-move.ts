// The move from version 0.3: accounts were in a config file, and only their sign-ins in this Pi. Each kept sign-in says
// all its account is made of (the redirect URI was always the default), so the account is made from it and nobody is asked to sign in again. A sign-in without an
// account is only ever from then (`account-store.ts`), so this needs no mark of being done: it goes on where a stop left
// it, and an account a person removed stays removed, as its sign-in went with it.

import { contribute, type Ctx, type FacetHost, type PiRoamPrincipal, reportError } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { AccountStore } from "./account-store.ts";
import { Microsoft365Kind } from "./contract.ts";
import { ACCOUNTS_READ_MAX } from "./own.ts";
import { microsoft365Plugin } from "./plugin.ts";
import { readKeptSignIn } from "./sign-in-store.ts";

/**
 * Makes the accounts of the sign-ins that have none, each by itself: one that can't be read is reported and left as it
 * is. Throws at the end when the vault failed for some, which is worth another try.
 */
export async function moveKeptSignIns(ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const store = await ctx.get(AccountStore, {});
	const failures: unknown[] = [];
	for (const { thing, email, token } of await store.unadopted({}, ctx)) {
		try {
			const signIn = await readKeptSignIn(thing, token, ctx);
			if (signIn === undefined) {
				const lost = new Error("its secret can't be read: a person adds the account again");
				reportError(`microsoft-365: moving a sign-in of ${thing}`, lost, ctx);
				continue;
			}
			// The row's email, not the secret's: it is what the account's sign-in is found by.
			const account = { email, clientId: signIn.clientId, tenant: signIn.tenant, redirectUri: "" };
			await store.adopt({ thing, account, token }, ctx);
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			failures.push(error);
		}
	}
	if (failures.length > 0) throw new AggregateError(failures, "Some sign-ins can't be moved yet.");
}

/**
 * Removes the secrets of the seeded connection that no kept sign-in names: what a stop left between an account's change
 * and its secret's end. A failure is reported, never in the way: the next start looks again.
 */
async function removeLostSecrets(ctx: Ctx<PiRoamPrincipal>): Promise<void> {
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

/** Serves the move on `host`, once as the plugin starts; `settled` runs after the first pass, however it went. */
export function serveSignInMove(host: FacetHost<PiRoamPrincipal>, settled: () => void): void {
	contribute(host, microsoft365Plugin.id("sign-in-move"), (self) => {
		let swept = false;
		// A pass that throws runs again after a while.
		self.onLive(async (ctx) => {
			try {
				// Only before `settled`: no sign-in starts until then, so none is being kept whose secret has no name yet.
				if (!swept) await removeLostSecrets(ctx);
				swept = true;
				await moveKeptSignIns(ctx);
			} finally {
				settled();
			}
		});
	});
}
