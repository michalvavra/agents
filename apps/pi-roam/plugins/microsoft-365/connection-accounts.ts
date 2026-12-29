// A connection's accounts on the server: listed for calls, and added, changed and removed as people do on its Settings
// face. What a person typed is checked here, whatever the page did; a refusal says why in the reader's language. Whoever
// stops an account from being signed in through its old app also ends that sign-in, waiting or kept.

import { BACKGROUND_CONTEXT, type Ctx, invalid, type PiRoamPrincipal, type ThingId } from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { parseClientId, parseTenant } from "./account-fields.ts";
import { type AccountApp, AccountStore } from "./account-store.ts";
import type { AccountChange, Accounts, NewAccount } from "./contract.ts";
import { isEmailAddress, normalizeEmailAddress } from "./email-address.ts";
import { messages } from "./messages.ts";
import { ACCOUNTS_MAX, ACCOUNTS_READ_MAX } from "./own.ts";
import type { SignInFlow } from "./sign-in-flow.ts";
import { removeSignInSecret } from "./sign-in-store.ts";

/** Every account and whether it is signed in: what a call picks its account from. */
export type AccountList = { listAccounts(): Promise<Accounts> };

/** The accounts of connection `thing`; each answer waits until the accounts of older versions moved (`moved`). */
export function createConnectionAccounts(
	host: ServerRuntime["host"],
	thing: ThingId,
	signIns: Pick<SignInFlow, "cancelSignIn">,
	moved: Promise<void>,
) {
	const appsNow = async (ctx: Ctx<PiRoamPrincipal>) => {
		await moved;
		const store = await ctx.get(AccountStore, {});
		return (await store.accounts.ofThing.page({ thing }, ACCOUNTS_READ_MAX, ctx)).items;
	};
	return {
		listAccounts: (): Promise<Accounts> =>
			host.root(async (ctx) => {
				const apps = await appsNow(ctx);
				const store = await ctx.get(AccountStore, {});
				const kept = (await store.signIns.ofThing.page({ thing }, ACCOUNTS_READ_MAX, ctx)).items;
				const signedIn = new Set(kept.map(({ email }) => email));
				return { accounts: apps.map(({ email }) => ({ email, signedIn: signedIn.has(email) })) };
			}, BACKGROUND_CONTEXT),

		/** The app `email` signs in through; throws when the connection has no such account. */
		appOf: (email: string): Promise<AccountApp> =>
			host.root(async (ctx) => {
				const wanted = normalizeEmailAddress(email);
				const app = (await appsNow(ctx)).find((one) => one.email === wanted);
				if (app === undefined) throw accountGone(wanted);
				return app;
			}, BACKGROUND_CONTEXT),

		async addAccount(account: NewAccount, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
			const email = account.email.trim();
			if (!isEmailAddress(email)) {
				throw invalid("args", `${email} is no email address`, { message: messages.message("badAddress", email) });
			}
			const app = {
				email: normalizeEmailAddress(email),
				clientId: checkedClientId(account.clientId),
				tenant: checkedTenant(account.tenant),
			};
			await moved;
			const added = await (await ctx.get(AccountStore, {})).add({ thing, app }, ctx);
			if (added.kind === "exists") {
				const message = messages.message("accountExists", app.email);
				throw invalid("args", `${app.email} is an account here already`, { message });
			}
			if (added.kind === "full") {
				const message = messages.message("tooManyAccounts", ACCOUNTS_MAX);
				throw invalid("args", `at most ${ACCOUNTS_MAX} accounts`, { message });
			}
			await removeSignInSecret(thing, added.token, ctx);
		},

		async editAccount(change: AccountChange, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
			const email = normalizeEmailAddress(change.email);
			const clientId = change.clientId === undefined ? undefined : checkedClientId(change.clientId);
			const tenant = change.tenant === undefined ? undefined : checkedTenant(change.tenant);
			await moved;
			const edited = await (await ctx.get(AccountStore, {})).edit({ thing, email, clientId, tenant }, ctx);
			if (edited.kind === "gone") throw accountGone(email);
			if (!edited.changed) return;
			await signIns.cancelSignIn(email);
			await removeSignInSecret(thing, edited.token, ctx);
		},

		async removeAccount(email: string, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
			const gone = normalizeEmailAddress(email);
			await moved;
			const token = await (await ctx.get(AccountStore, {})).remove({ thing, email: gone }, ctx);
			await signIns.cancelSignIn(gone);
			await removeSignInSecret(thing, token, ctx);
		},
	};
}

function checkedClientId(text: string): string {
	const clientId = parseClientId(text);
	if (clientId !== undefined) return clientId;
	throw invalid("args", "not an application (client) ID", { message: messages.message("badClientId") });
}

function checkedTenant(text: string): string {
	const tenant = parseTenant(text);
	if (tenant !== undefined) return tenant;
	throw invalid("args", "not a tenant", { message: messages.message("badTenant") });
}

function accountGone(email: string) {
	return invalid("args", `${email} is no account here`, { message: messages.message("accountGone", email) });
}
