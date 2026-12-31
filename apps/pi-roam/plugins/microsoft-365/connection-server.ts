// The connection's object on the server: each method handed to the part that does it, a failure told in its own words.
// Tokens never leave the server. Each connection's parts are one set per thing, so that calls side by side share a
// token's renewal and an account's turns. A set may hold a port (a sign-in's listener), so the registry of them has a
// life: `server.ts` opens and closes it with an object of the server's.

import { type FacetHost, invalid, isChordError, type PiRoamPrincipal, type ThingId } from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { AccountStore } from "./account-store.ts";
import { createConnectionAccounts } from "./connection-accounts.ts";
import { Microsoft365Kind } from "./contract.ts";
import { ACCOUNTS_READ_MAX } from "./own.ts";
import { normalizeEmailAddress } from "./email-address.ts";
import { createGraphClient } from "./graph-client.ts";
import { createApprovedSend, createMailDrafts } from "./mail-drafts.ts";
import { createMailSearch } from "./mail-search.ts";
import { createOutlookOverview } from "./outlook-overview.ts";
import { createSignInFlow } from "./sign-in-flow.ts";
import { secretSignInStore } from "./sign-in-store.ts";

/** Serves the connection kind on `host`, its things' parts kept in `connections`. */
export function serveConnection(host: FacetHost<PiRoamPrincipal>, connections: ConnectionRegistry): void {
	const sendApproved = createApprovedSend();
	thingServer(host, Microsoft365Kind, {
		implement: ({ thing, self }) => {
			const runtime = self.registry(ServerRuntime);
			const store = self.get(AccountStore, {});
			const parts = () => connections.partsOf(runtime.value.host, thing);
			return {
				// A builder: run only for a caller who may see it.
				accounts: () => {
					const accounts = self.liveQuery(store.accounts.ofThing, { thing }, { first: ACCOUNTS_READ_MAX });
					const signIns = self.liveQuery(store.signIns.ofThing, { thing }, { first: ACCOUNTS_READ_MAX });
					return self.derive([accounts, signIns], ([{ rows }, kept]) => {
						const signedIn = new Set(kept.rows.map(({ email }) => email));
						return rows.map((account) => ({ ...account, signedIn: signedIn.has(account.email) }));
					});
				},
				addAccount: async (account, ctx) => {
					await parts().accounts.addAccount(account, ctx);
					return null;
				},
				editAccount: async (change, ctx) => {
					await parts().accounts.editAccount(change, ctx);
					return null;
				},
				removeAccount: async ({ email }, ctx) => {
					await parts().accounts.removeAccount(email, ctx);
					return null;
				},
				read: (call, ctx) => inWords(() => parts().graph.call({ ...call, method: "GET" }, ctx.abortSignal)),
				write: (call, ctx) => inWords(() => parts().graph.call(call, ctx.abortSignal)),
				listAccounts: () => parts().accounts.listAccounts(),
				listUnreadMail: ({ page, account }, ctx) =>
					inWords(() => parts().overview.listUnreadMail(page, account, ctx.abortSignal)),
				listEvents: ({ from, to, account }, ctx) =>
					inWords(() => parts().overview.listEvents(from, to, account, ctx.abortSignal)),
				searchMail: (search, ctx) => inWords(() => parts().search.searchMail(search, ctx.abortSignal)),
				readThread: (args, ctx) => inWords(() => parts().search.readThread(args, ctx.abortSignal)),
				draftMail: (mail, ctx) => inWords(() => parts().drafts.draftMail(mail, ctx.abortSignal)),
				draftReply: (reply, ctx) => inWords(() => parts().drafts.draftReply(reply, ctx.abortSignal)),
				previewDraft: ({ draft, account }, ctx) =>
					inWords(() => parts().drafts.previewDraft(draft, account, ctx.abortSignal)),
				sendDraft: ({ approval }, ctx) => inWords(() => sendApproved(approval, parts().drafts, ctx)),
				startSignIn: ({ email }) =>
					inWords(async () => {
						await connections.cleaned;
						const { accounts, signIns } = parts();
						return { url: await signIns.startSignIn(await accounts.accountOf(email)) };
					}),
				signOut: ({ email }) =>
					inWords(async () => {
						await parts().store.remove(normalizeEmailAddress(email));
						return null;
					}),
			};
		},
		accepts: {
			// Another plugin's page, or a worker not reloaded yet, built against version 3: there is no file to name.
			3: { methods: { listAccounts: { result: ({ accounts }) => ({ accounts, configPath: "", problem: "" }) } } },
			// One built against version 4 knows of no redirect URI: an account it adds takes the default one.
			4: {
				state: {
					accounts: (accounts) =>
						accounts.map(({ email, clientId, tenant, signedIn }) => ({ email, clientId, tenant, signedIn })),
				},
				methods: {
					addAccount: { args: (account) => ({ ...account, redirectUri: "" }) },
					editAccount: { args: (change) => change },
				},
			},
		},
		// Its secrets go with it by themselves.
		deleted: async (thing, ctx) => {
			await connections.forget(thing);
			await (await ctx.get(AccountStore, {})).clear({ thing }, ctx);
		},
	});
}

/** Runs `work`; its failure's words, written for people here, reach whoever called. A refusal goes as it is. */
async function inWords<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		if (isChordError(error)) throw error;
		throw invalid("args", error instanceof Error ? error.message : String(error));
	}
}

/** The connections in use. Outside its life it still serves the calls that are ending, and starts no sign-in. */
export class ConnectionRegistry {
	readonly #connections = new Map<ThingId, ConnectionParts>();
	readonly #cleaned = Promise.withResolvers<void>();
	#isOpen = false;

	/** The parts of connection `thing`, made at its first call. */
	partsOf(host: ServerRuntime["host"], thing: ThingId): ConnectionParts {
		const kept = this.#connections.get(thing);
		if (kept !== undefined) return kept;
		const made = createConnectionParts(host, thing);
		// Its close takes effect at once, and it has no listener yet to wait for.
		if (!this.#isOpen) void made.signIns.close();
		this.#connections.set(thing, made);
		return made;
	}

	/** Settles once lost secrets are removed: a sign-in started before could lose its own, which has no row at first. */
	get cleaned(): Promise<void> {
		return this.#cleaned.promise;
	}

	/** Lost secrets are removed, or as many as can be now: sign-ins stop waiting for it. */
	settleCleanup(): void {
		this.#cleaned.resolve();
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

/** What serves one connection. */
type ConnectionParts = ReturnType<typeof createConnectionParts>;

function createConnectionParts(host: ServerRuntime["host"], thing: ThingId) {
	const store = secretSignInStore(host, thing);
	const signIns = createSignInFlow(store);
	const accounts = createConnectionAccounts(host, thing, signIns);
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
