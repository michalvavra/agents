// The connection on the server: Graph calls, mail, the lists apps show, and the accounts' sign-ins. Tokens never leave
// it.
import { checkValue, defineFacet, invalid, type RequestId, type ThingId, until } from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf, ServerRuntime, serveRequestTypes, thingServer } from "@earendil-works/pi-roam/v1/server";
import { accountList, normalizeEmail } from "./accounts.ts";
import { Microsoft365Kind, SendAnswer, SendApproval, WriteApproval } from "./contract.ts";
import { graph } from "./graph.ts";
import { mail } from "./mail.ts";
import { signIns } from "./sign-in.ts";
import { SignInRows, secretSignIns, serveSignInRows } from "./sign-in-store.ts";

type Connection = ReturnType<typeof connect>;

function connect(host: ServerRuntime["host"], thing: ThingId) {
	const store = secretSignIns(host, thing);
	const accounts = accountList(store);
	const signing = signIns(store);
	const microsoft = graph(accounts, signing);
	return { store, accounts, signing, microsoft, mail: mail(microsoft) };
}

export default defineFacet((host, self) => {
	serveRequestTypes(self, [WriteApproval, SendApproval]);
	serveSignInRows(host);
	// One per connection: calls side by side share a renewal.
	const connections = new Map<ThingId, Connection>();
	/** The approvals being sent now: one is sent once. */
	const sending = new Set<RequestId>();
	thingServer(host, Microsoft365Kind, {
		implement: ({ thing, self }) => {
			const runtime = self.registry(ServerRuntime);
			const here = () => {
				const connection = connections.get(thing) ?? connect(runtime.value.host, thing);
				connections.set(thing, connection);
				return connection;
			};
			return {
				read: (args, ctx) => said(() => here().microsoft.call({ ...args, method: "GET" }, ctx.abortSignal)),
				write: (args, ctx) => said(() => here().microsoft.call(args, ctx.abortSignal)),
				listAccounts: () => here().accounts.list(),
				listUnreadMail: ({ page, account }) => said(() => here().microsoft.unreadMail(page, account)),
				listEvents: ({ from, to, account }) => said(() => here().microsoft.events(from, to, account)),
				searchMail: (args, ctx) => said(() => here().mail.search(args, ctx.abortSignal)),
				readThread: (args, ctx) => said(() => here().mail.thread(args, ctx.abortSignal)),
				draftMail: (args, ctx) => said(() => here().mail.draft(args, ctx.abortSignal)),
				draftReply: (args, ctx) => said(() => here().mail.reply(args, ctx.abortSignal)),
				previewDraft: ({ draft, account }, ctx) => said(() => here().mail.preview(draft, account, ctx.abortSignal)),
				sendDraft: ({ approval }, ctx) =>
					said(async () => {
						// The person's own answer, read here: nothing the caller says stands in for it.
						const { outcome } = await ctx.get(RequestOutcomeOf, { request: approval });
						const settled = await until(outcome, () => true, ctx);
						if (settled.kind !== "resolved" || checkValue(SendAnswer, settled.result) !== undefined) {
							throw new Error("No person approved sending this mail.");
						}
						if (sending.has(approval)) throw new Error("This mail is being sent already.");
						sending.add(approval);
						try {
							// Checked just above.
							return await here().mail.send(settled.result as SendAnswer);
						} finally {
							sending.delete(approval);
						}
					}),
				startSignIn: ({ email }) =>
					said(async () => {
						const { accounts, signing } = here();
						const account = (await accounts.readConfig()).accounts.find(
							(one) => one.email === normalizeEmail(email),
						);
						if (account === undefined) throw new Error(`${email} is not in the config`);
						return { url: await signing.start(account) };
					}),
				signOut: async ({ email }) => {
					await here().store.remove(normalizeEmail(email));
					return null;
				},
			};
		},
		/** Its secrets go with it by themselves. */
		deleted: async (thing, ctx) => {
			connections.delete(thing);
			await (await ctx.get(SignInRows, {})).clear({ thing }, ctx);
		},
	});
});

/** Runs `work`; its failure's words, written for people here, reach whoever called. */
async function said<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		throw invalid("args", error instanceof Error ? error.message : String(error));
	}
}
