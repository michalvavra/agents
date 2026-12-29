// Each connection's parts on the server, one set per thing, so that calls side by side share a token's renewal and an
// account's turns. A set may hold a port (a sign-in's listener), so the registry has a life: `server.ts` opens and
// closes it with an object of the server's.

import type { ThingId } from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { createConnectionAccounts } from "./connection-accounts.ts";
import { createGraphClient } from "./graph-client.ts";
import { createMailDrafts } from "./mail-drafts.ts";
import { createMailSearch } from "./mail-search.ts";
import { createOutlookOverview } from "./outlook-overview.ts";
import { createSignInFlow } from "./sign-in-flow.ts";
import { secretSignInStore } from "./sign-in-store.ts";

/** What serves one connection. */
export type ConnectionParts = ReturnType<typeof createConnectionParts>;

/** The connections in use. Outside its life it still serves the calls that are ending, and starts no sign-in. */
export class ConnectionRegistry {
	readonly #connections = new Map<ThingId, ConnectionParts>();
	readonly #moved = Promise.withResolvers<void>();
	#isOpen = false;

	/** The parts of connection `thing`, made at its first call. */
	partsOf(host: ServerRuntime["host"], thing: ThingId): ConnectionParts {
		const kept = this.#connections.get(thing);
		if (kept !== undefined) return kept;
		const made = createConnectionParts(host, thing, this.#moved.promise);
		// Its close takes effect at once, and it has no listener yet to wait for.
		if (!this.#isOpen) void made.signIns.close();
		this.#connections.set(thing, made);
		return made;
	}

	/** The accounts of older versions moved, or as many as can be now: calls stop waiting for them. */
	settleMove(): void {
		this.#moved.resolve();
	}

	/** Lets sign-ins start: connections made before are made anew. */
	open(): void {
		this.#isOpen = true;
		this.#connections.clear();
	}

	/** Ends every sign-in still waiting for a browser and frees its port. */
	async close(): Promise<void> {
		this.#isOpen = false;
		await Promise.all([...this.#connections.values()].map(({ signIns }) => signIns.close()));
	}

	/** Forgets the deleted connection `thing`, ending its sign-in. */
	async forget(thing: ThingId): Promise<void> {
		const gone = this.#connections.get(thing);
		this.#connections.delete(thing);
		await gone?.signIns.close();
	}
}

function createConnectionParts(host: ServerRuntime["host"], thing: ThingId, moved: Promise<void>) {
	const store = secretSignInStore(host, thing);
	const signIns = createSignInFlow(store);
	const accounts = createConnectionAccounts(host, thing, signIns, moved);
	const graph = createGraphClient(accounts, signIns);
	return {
		store,
		accounts,
		signIns,
		graph,
		overview: createOutlookOverview(accounts, graph),
		search: createMailSearch(graph),
		drafts: createMailDrafts(graph),
	};
}
