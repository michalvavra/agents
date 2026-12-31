// What the Settings cases do on their server, in the test's process: find the connection, and finish a sign-in as
// Microsoft's page would.

import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { caseServer, within } from "@earendil-works/pi-roam/v1/testing";
import { AccountStore } from "../account-store.ts";
import { Microsoft365Kind } from "../contract.ts";
import { secretSignInStore } from "../sign-in-store.ts";

/** The seeded connection's id. */
export async function connectionId(): Promise<string> {
	return caseServer().host.root(async (ctx) => {
		const { thing } = await ctx.get(OneThing, { kind: Microsoft365Kind.name });
		return until(thing, (id) => id !== "", within("the connection", ctx));
	}, context);
}

/** Adds an account past the page, as another person's page would. */
export async function addAccount(thing: string, email: string, clientId: string, tenant: string): Promise<void> {
	const account = { email, clientId, tenant, redirectUri: "" };
	await caseServer().host.root(async (ctx) => {
		await (await ctx.get(AccountStore, {})).add({ thing: idOfCase(thing), account }, ctx);
	}, context);
}

/** Removes an account past the page. */
export async function removeAccount(thing: string, email: string): Promise<void> {
	await caseServer().host.root(async (ctx) => {
		await (await ctx.get(AccountStore, {})).remove({ thing: idOfCase(thing), email }, ctx);
	}, context);
}

/** Signs an account in through its app. */
export async function finishSignIn(thing: string, email: string, clientId: string, tenant: string): Promise<void> {
	await secretSignInStore(caseServer().host, idOfCase(thing)).keep({
		email,
		clientId,
		tenant,
		scopes: ["Mail.Read"],
		accessToken: "access",
		refreshToken: "refresh",
		expiresAt: Date.now() + 3_600_000,
	});
}

/** The id `connectionId` gave, back from the page as plain text. */
function idOfCase(thing: string) {
	return thing as Parameters<typeof secretSignInStore>[1];
}
