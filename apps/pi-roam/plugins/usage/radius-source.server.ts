// Radius as a subscription: its prepaid credit, from its billing API with Pi's own Radius sign-in. Its source is made
// here and not in a provider plugin, as Radius is Pi Roam's own.

import type { Context } from "@earendil-works/pi-roam/v1";
import { RadiusModels } from "@earendil-works/pi-roam/v1/radius";
import type { RadiusAccessValue } from "@earendil-works/pi-roam/v1/server/radius";
import type { SubscriptionReading, SubscriptionSource } from "./sources.ts";

const BALANCE_LIMIT_MS = 15 * 1000;

/** Radius's source with this Pi's sign-in; `undefined`: it isn't signed in to Radius. */
export function radiusSource(access: RadiusAccessValue | undefined): SubscriptionSource | undefined {
	if (access === undefined) return undefined;
	return {
		id: "radius",
		title: "Radius",
		// "-" is the organization the person is in.
		manageUrl: "https://radius.earendil.com/o/-/billing",
		billing: "usage",
		// Not a Radius provider someone added with a key of its own: that one has another balance.
		providerKind: RadiusModels.name,
		read: (ctx) => readRadiusBalance(access, ctx),
	};
}

async function readRadiusBalance(access: RadiusAccessValue, ctx: Context): Promise<SubscriptionReading> {
	const bearer = await access.token(ctx);
	const url = new URL(`/v1/organizations/${encodeURIComponent(access.organization)}/billing/balance`, access.gateway);
	const timeout = AbortSignal.timeout(BALANCE_LIMIT_MS);
	const response = await fetch(url, {
		headers: { authorization: `Bearer ${bearer}`, accept: "application/json" },
		// A redirect would carry the bearer to another address.
		redirect: "error",
		signal: ctx.abortSignal === undefined ? timeout : AbortSignal.any([timeout, ctx.abortSignal]),
	});
	if (!response.ok) throw new Error(`Radius's billing balance answered ${response.status}.`);
	// Radius's answer is a trust boundary: every field stays `unknown` until it is checked below.
	const body = (await response.json()) as {
		readonly currency?: unknown;
		readonly balance?: { readonly available?: unknown } | null;
	} | null;
	const available = body?.balance?.available;
	if (typeof available !== "number") throw new Error("Radius's billing balance named no available amount.");
	const currency = typeof body?.currency === "string" ? body.currency : "USD";
	return { credit: { remaining: available, currency }, windows: [] };
}
