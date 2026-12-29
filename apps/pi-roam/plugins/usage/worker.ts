// The agents' tools: `usage` reads every subscription's last reading (asking again when there is none), `refresh` reads
// them again now. Each answers the overview thing's snapshot.

import {
	agentTool,
	type Ctx,
	defineFacet,
	type IdOf,
	idOf,
	obj,
	type PiRoamPrincipal,
	ThingsList,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ProviderStatsKind, UsageSnapshot } from "./contract.ts";

/** This worker's session, once its tools are built. */
let session: SessionObjects["here"] | undefined;

const REFRESH_TOOL = agentTool(ProviderStatsKind.name, "refresh");

export default defineFacet((_host, self) => {
	thingTools(self, ProviderStatsKind, {
		description:
			"Subscription usage of the AI accounts this Pi is signed in to: each plan's limits as used percent per window " +
			"(5 hours, a week), when each resets, and Radius's prepaid credit left.",
		tools: ({ here }) => {
			session = here;
			return [usage(), refresh()];
		},
	});
});

/** The overview thing the session sees (Global's, seeded). */
async function overviewOf(ctx: Ctx<PiRoamPrincipal>): Promise<IdOf<typeof ProviderStatsKind>> {
	if (session !== undefined) {
		const { workspace } = session.info.value;
		const things = await ctx.get(ThingsList, { workspace, kind: ProviderStatsKind.name, from: "" });
		const listed = await things.list.watch(ctx);
		const nearest = listed.value.rows.findLast((row) => !row.hidden);
		await listed.stop();
		const overview = nearest && idOf(ProviderStatsKind, nearest);
		if (overview !== undefined) return overview;
	}
	throw new Error("No Provider stats applies in this session.");
}

function toolsNote(): string {
	return `Answer from it as it stands, saying when it was read; call \`${REFRESH_TOOL}\` first when it matters and it is stale.`;
}

function usage() {
	return defineTool({
		name: "usage",
		description: `Reads the usage of every subscription: plan limits used percent per window and their resets, and prepaid credits. ${toolsNote()}`,
		parameters: obj({}),
		structuredOutputSchema: UsageSnapshot,
		execute: async (_args, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const overview = await overviewOf(ctx);
					return (await getThingWith(ProviderStatsKind, overview, "read", ctx)).usage({}, ctx);
				}, context),
			),
	});
}

function refresh() {
	return defineTool({
		name: "refresh",
		description: `Asks every subscription source again (calls each CLI or API once) and answers the fresh usage. ${toolsNote()}`,
		parameters: obj({}),
		structuredOutputSchema: UsageSnapshot,
		execute: async (_args, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const overview = await overviewOf(ctx);
					const thing = await getThingWith(ProviderStatsKind, overview, "read", ctx);
					await thing.refresh({}, ctx);
					return thing.usage({}, ctx);
				}, context),
			),
	});
}
