// Sign-ins kept in memory, in place of Pi's Secrets, and one to start from.

import type { MicrosoftSignIn, SignInStore } from "../sign-in-store.ts";

/** Ann's sign-in: its access token is "old", its refresh token "again". */
export function annSignIn(expiresAt: number): MicrosoftSignIn {
	return {
		email: "ann@example.com",
		clientId: "client",
		tenant: "tenant",
		scopes: ["Mail.Read"],
		accessToken: "old",
		refreshToken: "again",
		expiresAt,
	};
}

/** Sign-ins in memory, in place of Pi's Secrets. */
export function memorySignIns(signIns: readonly MicrosoftSignIn[]): SignInStore {
	const kept = new Map(signIns.map((one) => [one.email, one]));
	return {
		emails: async () => [...kept.keys()],
		read: async (email) => kept.get(email),
		keep: async (signIn) => void kept.set(signIn.email, signIn),
		renew: async (signIn) => {
			if (!kept.has(signIn.email)) return false;
			kept.set(signIn.email, signIn);
			return true;
		},
		remove: async (email) => void kept.delete(email),
	};
}
