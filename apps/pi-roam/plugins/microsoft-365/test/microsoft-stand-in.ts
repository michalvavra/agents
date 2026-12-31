// A stand-in for Microsoft: one account, its sign-in in memory, and every request kept and answered by the case.

import type { TestContext } from "node:test";
import type { AccountSetup } from "../account-store.ts";
import type { AccountList } from "../connection-accounts.ts";
import { createGraphClient } from "../graph-client.ts";
import { createSignInFlow, type FetchFunction } from "../sign-in-flow.ts";
import { annSignIn, memorySignIns } from "./memory-sign-ins.ts";

export const EMAIL = "ann@example.com";
export const REDIRECT = "http://localhost:53999/callback";
/** The account, and the app it signs in through; its own address, so a Pi running here may have the default one. */
export const ANN: AccountSetup = { email: EMAIL, clientId: "client", tenant: "tenant", redirectUri: REDIRECT };
/** A sign-in's end far enough away that nothing renews it. */
export const LATER = Date.now() + 3_600_000;

/** A request as Microsoft would get it. */
export type SentRequest = { readonly url: string; readonly init: RequestInit };

/** The connection's parts, Ann signed in until `expiry` (`null`: signed out), Microsoft answering as `answer` says. */
export function microsoftStandIn(
	t: TestContext,
	expiry: number | null,
	answer: (sent: SentRequest) => Response | Promise<Response>,
) {
	const store = memorySignIns(expiry === null ? [] : [annSignIn(expiry)]);
	const sent: SentRequest[] = [];
	const fetch: FetchFunction = async (url, init = {}) => {
		const one = { url: String(url), init };
		sent.push(one);
		return answer(one);
	};
	const accounts: AccountList = {
		listAccounts: async () => ({
			accounts: [{ email: EMAIL, signedIn: (await store.read(EMAIL)) !== undefined }],
		}),
	};
	const signIns = createSignInFlow(store, fetch);
	t.after(() => signIns.close());
	return { store, accounts, signIns, sent, graph: createGraphClient(accounts, signIns, fetch) };
}

/** An answer of `value` as JSON. */
export function jsonAnswer(value: unknown, status = 200): Response {
	return Response.json(value, { status });
}

/** Microsoft's answer with a new token. */
export function newTokenAnswer(): Response {
	return jsonAnswer({ access_token: "new", refresh_token: "next", expires_in: 3600 });
}

/** The Authorization a request went with. */
export function bearerOf({ init }: SentRequest): string | null {
	return new Headers(init.headers).get("Authorization");
}
