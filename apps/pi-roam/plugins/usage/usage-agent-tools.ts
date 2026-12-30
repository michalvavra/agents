// The agents' tools: `usage` answers every subscription's last reading (reading those never read), `refresh` reads them,
// or one of them, again, and `available-models` suggests models from the person's preferences, given only while these
// are on. Each finds the one Usage thing by itself. Worker code only.

import {
	agentTool,
	type Context,
	type Ctx,
	described,
	forbidden,
	idOf,
	invalid,
	obj,
	opt,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	str,
	ThingsList,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { type ModelProvider, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { chord, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, type InterfaceHeld } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	AvailableModels,
	type AvailableModelsInput,
	availableModels,
	preferredModels,
	type SessionProvider,
	sourcesInQuestion,
} from "./available-models.ts";
import { FRESH_FIGURES_MS, UsageFigures, UsageOverviewKind } from "./contract.ts";
import { plainSnapshot } from "./plain-snapshot.ts";
import { SuggestionEntry, type SuggestionRecord, suggestionRecord } from "./suggestion-record.ts";

/** How long agents wait for new figures; the server goes on reading, and they get the last ones meanwhile. */
const REFRESH_WAIT_MS = 10 * 1000;

/** The namespace's line while there are no preferences to ask about. */
export const USAGE_DESCRIPTION =
	"Subscription usage of the AI accounts this Pi is signed in to: each plan's limits as used percent per window " +
	"(5 hours, a week), when each resets, and Radius's prepaid credit left.";

/** The namespace's line while there are. A prompt may cut it after some 80 characters: what it is for comes first. */
export const PREFERENCES_DESCRIPTION =
	"Check before choosing a model for a subagent: preferred models by live subscription usage and credits.";

/** A model provider as the session's agents hold it. */
export type HeldModelProvider = InterfaceHeld<typeof ModelProvider>;

const REFRESH_TOOL = agentTool(UsageOverviewKind.name, "refresh");
/** What agents are to make of a reset: they would look for a way to use it. */
const RESETS_NOTE =
	"`limitResets`: resets of a used up limit that the person may use by hand. Mention them where they help; never try to use one.";
const HOW_TO_ANSWER = `Answer from it as it stands, saying when it was read; call \`${REFRESH_TOOL}\` first when it matters and it is stale. ${RESETS_NOTE}`;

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

/** `usage`, for the agents of `session`. */
export function usageTool(session: SessionId) {
	return defineTool({
		name: agentTool(UsageOverviewKind.name, "usage"),
		description: `Reads the usage of every subscription: plan limits used percent per window and their resets, and prepaid credits. ${HOW_TO_ANSWER}`,
		parameters: obj({}),
		structuredOutputSchema: UsageFigures,
		execute: async (_args, _api, context) =>
			answered(await chord(async (ctx) => (await openUsage(session, ctx)).usage({}, ctx), context)),
	});
}

/** `refresh`, for the agents of `session`. */
export function refreshTool(session: SessionId) {
	return defineTool({
		name: REFRESH_TOOL,
		description: `Asks every subscription source, or only \`source\`, again (calls each CLI or API once) and answers the fresh usage. ${HOW_TO_ANSWER}`,
		parameters: obj({
			source: opt(described(str({ min: 1, max: 200 }), "Asks only this one: a report's `id`. Left out: every one")),
		}),
		structuredOutputSchema: UsageFigures,
		execute: async (args, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const usage = await openUsage(session, ctx);
					await usage.refresh(args, ctx);
					// Not `usage`, which reads what was never read: only what was asked for is.
					return plainSnapshot(usage.snapshot.value, Date.now());
				}, context),
			),
	});
}

/** `available-models`, for the agents of `session`, whose model providers `heldProviders` answers. */
export function availableModelsTool(session: SessionId, heldProviders: () => readonly HeldModelProvider[]) {
	return defineTool({
		name: agentTool(UsageOverviewKind.name, "available-models"),
		description:
			"Suggests models from the person's preferences and current usage. Check it before choosing a model for a " +
			"subagent. A model the person named or set always takes priority. `recommended`: use these, best first. " +
			"`askFirst`: only after the person agreed. `skipped`: preferred, but used up or signed out for now. Give " +
			"`provider` and `model` to a subagent or a session as they are. `billing` `usage`: each answer costs money; " +
			"`cost` is dollars per million tokens. Figures older than 5 minutes are read again first. " +
			RESETS_NOTE,
		parameters: obj({
			query: opt(
				described(
					str({ max: 200 }),
					'Finds models by provider, name or id, each word a prefix: "opus", "radius deep"',
				),
			),
		}),
		structuredOutputSchema: AvailableModels,
		execute: async ({ query }, api, context) => {
			const { answer, record } = await chord(async (ctx) => {
				const usage = await openUsage(session, ctx);
				// A call may come just after someone turned them off.
				if (!usage.modelPreferences.value.enabled)
					throw forbidden("usage: the model preferences are turned off, so there is nothing to suggest");
				const providers = await sessionProviders(session, heldProviders, ctx);
				const input = (): AvailableModelsInput => ({
					preferences: usage.modelPreferences.value,
					reports: usage.snapshot.value.reports,
					providers,
					query,
					now: Date.now(),
				});
				await refreshSources(sourcesInQuestion(input()), usage, ctx);
				const asked = input();
				const answer = availableModels(asked);
				return { answer, record: suggestionRecord(asked, preferredModels(asked), answer) };
			}, context);
			await keepSuggestion(api, record, context);
			return answered(answer);
		},
	});
}

/** Keeps `record` with the conversation. It is for stats: where it can't be kept, the answer is as good without it. */
export async function keepSuggestion(
	api: Pick<ToolExecutionApi, "commit" | "conversationId">,
	record: SuggestionRecord,
	context: Context,
): Promise<void> {
	try {
		await api.commit((tx) => tx.appendEntry(SuggestionEntry, api.conversationId, { data: record }), context);
	} catch (error) {
		if (context.abortSignal?.aborted !== true) reportError("usage: keeping a suggestion failed", error, context);
	}
}

type UsageForAgents = Awaited<ReturnType<typeof openUsage>>;

/** Has the figures of `sources` read again where they are old. Failing or taking long, it leaves the last ones. */
async function refreshSources(sources: readonly string[], usage: UsageForAgents, ctx: Ctx<PiRoamPrincipal>) {
	const timeout = AbortSignal.timeout(REFRESH_WAIT_MS);
	const signal = ctx.abortSignal === undefined ? timeout : AbortSignal.any([timeout, ctx.abortSignal]);
	// `withAbortSignal` changes the signal alone and is typed for any context: the principal is still `ctx`'s.
	const limited = withAbortSignal(signal, ctx) as Ctx<PiRoamPrincipal>;
	await Promise.allSettled(sources.map((source) => usage.refresh({ source, maxAge: FRESH_FIGURES_MS }, limited)));
	ctx.abortSignal?.throwIfAborted();
}

/** The model providers the agents of `session` may use, with their models as Pi's own list of models has them. */
export async function sessionProviders(
	session: SessionId,
	heldProviders: () => readonly HeldModelProvider[],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<readonly SessionProvider[]> {
	const models = await ctx.get(SessionModels, { workspace: session, agents: "own" });
	const list = models.list;
	if (list === undefined) throw forbidden("usage: this session's models can't be read here");
	// Just opened, the list may still wait for its providers: until then it is empty, which would read as "no models".
	await until(models.complete, (isComplete) => isComplete, ctx);
	const rows = await list({}, ctx);
	// Asked for only now: one may have come while the list was waited for.
	const held = heldProviders();
	return rows.flatMap((row) => {
		const thing = held.find((other) => other.thing === row.provider);
		if (thing === undefined) return [];
		return {
			provider: row.provider,
			kind: thing.kind,
			name: row.name,
			depth: thing.depth,
			signedIn: thing.ref.info.value.status === "signedIn",
			models: row.models,
		};
	});
}
