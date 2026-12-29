// The connection's object on the server: each method handed to the part that does it, a failure told in its own words.
// Tokens never leave the server.

import { type FacetHost, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { createApprovedSend } from "./approved-send.ts";
import type { ConnectionRegistry } from "./connection-registry.ts";
import { Microsoft365Kind } from "./contract.ts";
import { normalizeEmailAddress } from "./email-address.ts";
import { SignInRows } from "./sign-in-store.ts";

/** Serves the connection kind on `host`, its things' parts kept in `connections`. */
export function serveConnection(host: FacetHost<PiRoamPrincipal>, connections: ConnectionRegistry): void {
	const sendApproved = createApprovedSend();
	thingServer(host, Microsoft365Kind, {
		implement: ({ thing, self }) => {
			const runtime = self.registry(ServerRuntime);
			const parts = () => connections.partsOf(runtime.value.host, thing);
			return {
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
						const wanted = normalizeEmailAddress(email);
						const account = (await accounts.readAccounts()).accounts.find((one) => one.email === wanted);
						if (account === undefined) throw new Error(`${email} is not in the config`);
						return { url: await signIns.startSignIn(account) };
					}),
				signOut: ({ email }) =>
					inWords(async () => {
						await parts().store.remove(normalizeEmailAddress(email));
						return null;
					}),
			};
		},
		// Its secrets go with it by themselves.
		deleted: async (thing, ctx) => {
			await connections.forget(thing);
			await (await ctx.get(SignInRows, {})).clear({ thing }, ctx);
		},
	});
}

/** Runs `work`; its failure's words, written for people here, reach whoever called. */
async function inWords<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		throw invalid("args", error instanceof Error ? error.message : String(error));
	}
}
