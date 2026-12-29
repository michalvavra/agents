// The connection's Settings in a real browser, its calls a stand-in: each account's row acts alone, and the list is read
// again until a sign-in is done.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { ConnectionSettings } from "../connection-settings.tsx";
import type { Account, Accounts } from "../contract.ts";

const ANN = "ann@example.com";
const LEO = "leo@example.com";
const PAGE = "https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize?state=x";

type Props = Parameters<typeof ConnectionSettings>[0];

/** A connection with `accounts`, which the case changes; its `signOut` ends when the case says. */
function standInConnection(accounts: Account[]) {
	const calls: string[] = [];
	const signedOut = Promise.withResolvers<null>();
	const listAccounts = async (): Promise<Accounts> => ({
		accounts: [...accounts],
		configPath: "/config.json",
		problem: "",
	});
	const manage = {
		listAccounts,
		startSignIn: async ({ email }: { readonly email: string }) => {
			calls.push(`in ${email}`);
			return { url: PAGE };
		},
		signOut: ({ email }: { readonly email: string }) => {
			calls.push(`out ${email}`);
			return signedOut.promise;
		},
	};
	// What the component reads of a hold; the rest of one needs a server.
	const held = { can: { view: { listAccounts }, manage } } as unknown as Props["held"];
	return { calls, held, signedOut };
}

/** The Settings part on `held`. */
function settings(held: Props["held"], readOnly = false) {
	// The props the component reads.
	return <ConnectionSettings {...({ held, readOnly } as Props)} />;
}

describe("ConnectionSettings", () => {
	it("lets a row act while another row's call is out", async () => {
		const page = await componentPage();
		const { calls, held, signedOut } = standInConnection([
			{ email: ANN, signedIn: true },
			{ email: LEO, signedIn: false },
		]);
		page.render(settings(held));
		await page.user.click(await page.screen.findByRole("button", { name: "Sign out" }));
		assert.deepEqual(calls, [`out ${ANN}`]);
		const signIn = await page.screen.findByRole("button", { name: "Sign in" });
		assert.equal(signIn.matches(":disabled, [aria-disabled=true]"), false, "the other row is free");
		await page.user.click(signIn);
		const link = await page.screen.findByRole("link", { name: "Continue at Microsoft" });
		assert.equal(link.getAttribute("href"), PAGE);
		assert.deepEqual(calls, [`out ${ANN}`, `in ${LEO}`]);
		signedOut.resolve(null);
	});

	it("shows the account signed in once Microsoft's page is done", async () => {
		const page = await componentPage();
		const accounts: Account[] = [{ email: LEO, signedIn: false }];
		const { held } = standInConnection(accounts);
		page.render(settings(held));
		await page.user.click(await page.screen.findByRole("button", { name: "Sign in" }));
		await page.screen.findByRole("link", { name: "Continue at Microsoft" });
		accounts[0] = { email: LEO, signedIn: true };
		await page.screen.findByRole("button", { name: "Sign out" }, { timeout: 30_000 });
		assert.ok(page.screen.queryByRole("link", { name: "Continue at Microsoft" }) === null);
	});

	it("says a row's refusal in that row", async () => {
		const page = await componentPage();
		const { held, signedOut } = standInConnection([
			{ email: ANN, signedIn: true },
			{ email: LEO, signedIn: false },
		]);
		page.render(settings(held));
		await page.user.click(await page.screen.findByRole("button", { name: "Sign out" }));
		signedOut.reject(new Error("no"));
		const problem = await page.screen.findByRole("alert");
		assert.match(problem.closest("li")?.textContent ?? "", /^ann@example\.com/);
	});

	it("offers nothing to press where it is read only", async () => {
		const page = await componentPage();
		page.render(settings(standInConnection([{ email: ANN, signedIn: true }]).held, true));
		await page.screen.findByText("Signed in");
		assert.equal(page.screen.queryAllByRole("button").length, 0);
	});
});
