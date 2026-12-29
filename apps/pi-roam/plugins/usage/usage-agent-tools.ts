// The agents' tools: `usage` answers every subscription's last reading (reading those never read), `refresh` reads them
// all again. Both find the one Usage thing by themselves, so neither takes an argument. Worker code only.

import {
	agentTool,
	type Ctx,
	idOf,
	invalid,
	obj,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	type KindToolsDeclaration,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { UsageOverviewKind, UsageSnapshot } from "./contract.ts";

const REFRESH_TOOL = agentTool(UsageOverviewKind.name, "refresh");
const HOW_TO_ANSWER = `Answer from it as it stands, saying when it was read; call \`${REFRESH_TOOL}\` first when it matters and it is stale.`;

/** The Usage thing's tools for the agents of `session`, as `thingTools` takes them. */
export function usageAgentTools(session: SessionId): KindToolsDeclaration {
	return {
		description:
			"Subscription usage of the AI accounts this Pi is signed in to: each plan's limits as used percent per window " +
			"(5 hours, a week), when each resets, and Radius's prepaid credit left.",
		tools: () => [usageTool(session), refreshTool(session)],
	};
}

/** The Usage thing the session is given, opened as its agents may read it. */
async function openUsage(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: UsageOverviewKind.name, from: "" });
	const listed = await things.list.watch(ctx);
	const nearest = listed.value.rows.findLast((row) => !row.hidden);
	await listed.stop();
	const overview = nearest && idOf(UsageOverviewKind, nearest);
	if (overview === undefined) throw invalid("args", "usage: this session is given no Usage thing");
	return getThingWith(UsageOverviewKind, overview, "read", ctx);
}

function usageTool(session: SessionId) {
	return defineTool({
		name: "usage",
		description: `Reads the usage of every subscription: plan limits used percent per window and their resets, and prepaid credits. ${HOW_TO_ANSWER}`,
		parameters: obj({}),
		structuredOutputSchema: UsageSnapshot,
		execute: async (_args, _api, context) =>
			answered(await chord(async (ctx) => (await openUsage(session, ctx)).usage({}, ctx), context)),
	});
}

function refreshTool(session: SessionId) {
	return defineTool({
		name: "refresh",
		description: `Asks every subscription source again (calls each CLI or API once) and answers the fresh usage. ${HOW_TO_ANSWER}`,
		parameters: obj({}),
		structuredOutputSchema: UsageSnapshot,
		execute: async (_args, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const usage = await openUsage(session, ctx);
					await usage.refresh({}, ctx);
					return usage.usage({}, ctx);
				}, context),
			),
	});
}
