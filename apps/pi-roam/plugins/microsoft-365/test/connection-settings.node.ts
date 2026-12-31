// What the Settings cases do on their server, in the test's process: find the connection, add and remove accounts past the
// page, and finish a sign-in as Microsoft's page would.

import assert from "node:assert/strict";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	type PiRoamPrincipal,
	until,
	withTicks,
	type WithTicks,
} from "@earendil-works/pi-roam/v1";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { caseServer, owner, within } from "@earendil-works/pi-roam/v1/testing";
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
export async function removeAccount(email: string): Promise<void> {
	await managing(async (manage, ctx) => {
		await manage.removeAccount({ email }, ctx);
	});
}

/** Removes every account past the page, which also ends a sign-in still waiting. */
export async function removeAccounts(): Promise<void> {
	await managing(async (manage, ctx) => {
		const accounts = await until(manage.accounts, () => true, within("the accounts", ctx));
		for (const { email } of accounts) await manage.removeAccount({ email }, ctx);
	});
}

type ManagedConnection = WithTicks<(typeof Microsoft365Kind)["contract"], ["manage"]>;

/** Runs `act` as the owner, on the connection as another page of theirs holds it. */
async function managing(act: (manage: ManagedConnection, ctx: Ctx<PiRoamPrincipal>) => Promise<void>): Promise<void> {
	const server = caseServer();
	const thing = idOfCase(await connectionId());
	const workspace = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const client = await server.client(await owner(server, context), context);
	await client.root(async (ctx) => {
		const manage = withTicks(await ctx.get(Microsoft365Kind.contract, { workspace, thing }), "manage");
		assert.ok(manage);
		await act(manage, ctx);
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
