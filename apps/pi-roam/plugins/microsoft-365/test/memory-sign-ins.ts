import type { SignIn, SignInStore } from "../sign-in-store.ts";

/** Sign-ins in memory, in place of Pi's Secrets. */
export function memorySignIns(signIns: readonly SignIn[]): SignInStore {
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
