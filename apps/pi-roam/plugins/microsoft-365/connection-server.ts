// The connection's object on the server: each method handed to the part that does it, a failure told in its own words.
// Tokens never leave the server.

import { type FacetHost, invalid, isChordError, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { createApprovedSend } from "./approved-send.ts";
import { AccountStore } from "./account-store.ts";
import type { ConnectionRegistry } from "./connection-registry.ts";
import { Microsoft365Kind } from "./contract.ts";
import { ACCOUNTS_READ_MAX } from "./own.ts";
import { normalizeEmailAddress } from "./email-address.ts";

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
					const apps = self.liveQuery(store.accounts.ofThing, { thing }, { first: ACCOUNTS_READ_MAX });
					const signIns = self.liveQuery(store.signIns.ofThing, { thing }, { first: ACCOUNTS_READ_MAX });
					return self.derive([apps, signIns], ([{ rows }, kept]) => {
						const signedIn = new Set(kept.rows.map(({ email }) => email));
						return rows.map((app) => ({ ...app, signedIn: signedIn.has(app.email) }));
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
						const { accounts, signIns } = parts();
						return { url: await signIns.startSignIn(await accounts.appOf(email)) };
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
