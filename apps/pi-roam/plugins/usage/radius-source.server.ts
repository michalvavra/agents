// Radius as a subscription: its prepaid credit, from its billing API with Pi's own Radius sign-in. Its source is made
// here and not in a provider plugin, as Radius is Pi Roam's own.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { SubscriptionReading, SubscriptionSource } from "./contract.ts";

type Access = { readonly gateway: string; readonly organization: string; token(ctx: unknown): Promise<string> };

/** Radius's source from the value of `RadiusAccess`; `undefined`: this Pi isn't signed in to Radius. */
export function radiusSource(value: unknown): SubscriptionSource | undefined {
	const access = accessIn(value);
	if (access === undefined) return undefined;
	return {
		id: "radius",
		title: "Radius",
		// "-" is the organization the person is in.
		manageUrl: "https://radius.earendil.com/o/-/billing",
		billing: "usage",
		read: (ctx) => readBalance(access, ctx),
	};
}

/** The access in its registry's value, itself a watchable. */
function accessIn(value: unknown): Access | undefined {
	const inner = typeof value === "object" && value !== null && "value" in value ? value.value : value;
	return inner === undefined || inner === null ? undefined : (inner as Access);
}

async function readBalance(access: Access, ctx: Context): Promise<SubscriptionReading> {
	const bearer = await access.token(ctx);
	const url = new URL(`/v1/organizations/${encodeURIComponent(access.organization)}/billing/balance`, access.gateway);
	const timeout = AbortSignal.timeout(15_000);
	const response = await fetch(url, {
		headers: { authorization: `Bearer ${bearer}`, accept: "application/json" },
		redirect: "error",
		signal: ctx.abortSignal === undefined ? timeout : AbortSignal.any([timeout, ctx.abortSignal]),
	});
	if (!response.ok) throw new Error(`Radius's billing balance answered ${response.status}.`);
	const body = (await response.json()) as { currency?: unknown; balance?: { available?: unknown } };
	const available = body.balance?.available;
	if (typeof available !== "number") throw new Error("Radius's billing balance named no available amount.");
	return {
		credit: { remaining: available, currency: typeof body.currency === "string" ? body.currency : "USD" },
		windows: [],
	};
}
