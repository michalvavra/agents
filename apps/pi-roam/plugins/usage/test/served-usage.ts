// The one Usage thing of a test's server, held over a link as a person's page holds it.

import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	idOf,
	type PiRoamPrincipal,
	type Reference,
	ThingsList,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { type TestServer, within } from "@earendil-works/pi-roam/v1/testing";
import { type UsageOverviewId, UsageOverviewKind } from "../contract.ts";

/** This plugin's folder, for a server's `plugins`. */
export const USAGE_PLUGIN = fileURLToPath(new URL("../", import.meta.url));

export type UsageReference = Reference<(typeof UsageOverviewKind)["contract"]>;

/** The workspace of `server`'s Pi, which has the Usage thing. */
export function piOf(server: TestServer): Promise<WorkspaceId> {
	return server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
}

/** Runs `use` with the Usage thing as `principal` gets it over a link of their own. */
export async function withUsage<T>(
	server: TestServer,
	principal: PiRoamPrincipal,
	use: (usage: UsageReference, ctx: Ctx<PiRoamPrincipal>, thing: UsageOverviewId) => Promise<T>,
): Promise<T> {
	const pi = await piOf(server);
	const client = await server.client(principal, context);
	return client.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: pi, kind: UsageOverviewKind.name, from: "" });
		const { rows } = await until(things.list, ({ rows }) => rows.length > 0, within("the Usage thing", ctx));
		const thing = rows.map((row) => idOf(UsageOverviewKind, row)).find((id) => id !== undefined);
		assert.ok(thing !== undefined);
		return use(await ctx.get(UsageOverviewKind.contract, { workspace: pi, thing }), ctx, thing);
	}, context);
}
