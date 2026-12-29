// How an agent's tool reaches its connection: the one the call names, else the nearest the session has, opened for that
// call alone with the tick the call needs.

import {
	type Ctx,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	type WithTicks,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { getThingWith } from "@earendil-works/pi-roam/v1/worker/harness";
import { type Microsoft365Id, Microsoft365Kind } from "./contract.ts";

/** What a tool may ask for: the kind's ticks for agents. */
type AgentTick = "graphRead" | "graphWrite";

/** A tool's or a hook's context, as Durable gives it. */
type ToolContext = Parameters<typeof chord>[1];

/** Runs `call` on the connection `named` (`undefined`: the nearest `session` has) with `tick` granted. */
export function callConnection<const T extends AgentTick, R>(
	session: SessionId,
	named: Microsoft365Id | undefined,
	tick: T,
	call: (connection: WithTicks<(typeof Microsoft365Kind)["contract"], [T]>, ctx: Ctx<PiRoamPrincipal>) => Promise<R>,
	context: ToolContext,
): Promise<R> {
	return chord(async (ctx) => {
		const connection = named ?? (await nearestConnection(session, ctx));
		return call(await getThingWith(Microsoft365Kind, connection, tick, ctx), ctx);
	}, context);
}

/** The nearest connection that applies in `session`: its own place's, else one from above. */
async function nearestConnection(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<Microsoft365Id> {
	const things = await ctx.get(ThingsList, { workspace: session, kind: Microsoft365Kind.name, from: "" });
	const listed = await things.list.watch(ctx);
	const nearest = listed.value.rows.findLast((row) => !row.hidden);
	await listed.stop();
	const connection = nearest && idOf(Microsoft365Kind, nearest);
	if (connection === undefined) throw new Error("No Microsoft 365 connection applies in this session.");
	return connection;
}
