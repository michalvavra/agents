// TypeSafe on the Usage page: that it is paid for by use, and where its credit is. TypeSafe has no way to ask for the
// credit with an API key (its openapi.json, checked in December 2026, has its models and its answers alone), so the
// page says so in place of a figure. Its source is made here, as the provider is Pi Roam's own.

import {
	type Context,
	type Ctx,
	type KindName,
	type NativeWatchable,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Self,
	type ThingId,
	ThingsList,
	untilAborted,
	type Watchable,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ModelProviderInfo, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime, thingAs } from "@earendil-works/pi-roam/v1/server";
import type { SubscriptionSource } from "./sources.ts";

/** Pi Roam's own TypeSafe provider: its plugin names a kind after each provider. */
const TYPESAFE_KIND = "pi.providers.typesafe" as KindName;

/** TypeSafe's source, shown while a provider of it is signed in. */
export const TYPESAFE_SOURCE: SubscriptionSource = {
	id: "typesafe",
	title: "TypeSafe",
	manageUrl: "https://console.typesafe.ai/settings/billing",
	billing: "usage",
	// Classifiers alone: nothing an agent could be told to run on.
	hasChatModels: false,
	read: async () => ({ windows: [], note: "TypeSafe doesn't report how much credit is left. Its own page shows it." }),
};

/** A watch of a model provider's sign-in, as far as it is used. */
type SignInWatch = Pick<
	Awaited<ReturnType<Watchable<Pick<ModelProviderInfo, "status">>["watch"]>>,
	"value" | "start" | "closed"
>;

/** Opens a model provider and watches how it is signed in. */
export type WatchSignIn = (provider: ProviderId, ctx: Ctx<PiRoamPrincipal>) => Promise<SignInWatch>;

/**
 * Whether a TypeSafe provider in Global is signed in, as long as `self` lives. Asks Pi alone, never TypeSafe. A watch
 * that is lost, as while the providers' plugin is applied, starts all of it anew: Chord tries a failed routine again.
 */
export function followTypesafeSignIn(
	self: Self<PiRoamPrincipal>,
	watchSignIn: WatchSignIn = signInWatcher(self),
): NativeWatchable<boolean> {
	const runtime = self.registry(ServerRuntime);
	const isSignedIn = self.writable(false);
	const signedIn = new Map<ThingId, boolean>();
	const holds = new Map<ThingId, () => void>();
	const tell = () => isSignedIn.set([...signedIn.values()].includes(true));

	/** Follows whether `thing` is signed in, until its hold is let go of; `lost` when it can't any more. */
	const follow = (thing: ThingId, own: Context, lost: (error: unknown) => void) => {
		const { context, cancel } = withCancel(own);
		holds.set(thing, cancel);
		const take = (status: string) => {
			signedIn.set(thing, status === "signedIn");
			tell();
		};
		// In a scope of its own, held as the server: what it opens goes with it.
		const following = runtime.value.host.root(async (ctx) => {
			// The list has things of Pi's own kind alone, which implements the interface.
			const info = await watchSignIn(thing as ProviderId, ctx);
			take(info.value.status);
			info.start(async (call) => {
				if (call.kind === "value") take(call.value.status);
			});
			await untilLost(info.closed, ctx);
		}, context);
		following.catch((error: unknown) => {
			if (context.abortSignal?.aborted !== true) lost(error);
		});
	};
	const sync = (things: readonly ThingId[], own: Context, lost: (error: unknown) => void) => {
		for (const [thing, stop] of holds) {
			if (things.includes(thing)) continue;
			stop();
			holds.delete(thing);
			signedIn.delete(thing);
		}
		tell();
		for (const thing of things) if (!holds.has(thing)) follow(thing, own, lost);
	};
	self.onLive(async (ctx) => {
		const failure = Promise.withResolvers<never>();
		const things = await ctx.get(ThingsList, { workspace: PI_WORKSPACE, kind: TYPESAFE_KIND, from: "" });
		const list = await things.list.watch(ctx);
		const listed = ({ rows }: typeof list.value) => rows.filter(({ hidden }) => !hidden).map(({ thing }) => thing);
		try {
			sync(listed(list.value), ctx, failure.reject);
			list.start(async (call) => {
				if (call.kind === "value") sync(listed(call.value), ctx, failure.reject);
			});
			await Promise.race([untilLost(list.closed, ctx), failure.promise]);
		} finally {
			// The next try begins with nothing held.
			if (ctx.abortSignal?.aborted !== true) sync([], ctx, () => {});
		}
	});
	return isSignedIn;
}

/** Waits for `ctx`'s end; throws where the watch that `closed` is about ends before. */
async function untilLost(closed: Promise<unknown>, ctx: Context): Promise<void> {
	await Promise.race([untilAborted(ctx), closed]);
	if (ctx.abortSignal?.aborted !== true) throw new Error("michalvavra.usage: a watch of TypeSafe's sign-in ended");
}

function signInWatcher(self: Self<PiRoamPrincipal>): WatchSignIn {
	const asProvider = thingAs(self, ModelProvider);
	return async (thing, ctx) => (await asProvider({ workspace: PI_WORKSPACE, thing }, ctx)).info.watch(ctx);
}
