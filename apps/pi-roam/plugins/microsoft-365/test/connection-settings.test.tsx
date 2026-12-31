// The connection's Settings in a real browser, on the plugin's own server: accounts are added, changed, removed and
// signed in and out there, and what is wrong is said where it was typed.
// roam-test: server shared/page-server.ts

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { ConnectionSettings } from "../connection-settings.tsx";
import { type Microsoft365Id, Microsoft365Kind } from "../contract.ts";
import { addAccount, connectionId, finishSignIn, removeAccount } from "./connection-settings.node.ts";

const ANN = "ann@example.com";
const LEO = "leo@example.com";
const APP = "11111111-2222-4333-8444-555555555555";
const OTHER_APP = "99999999-2222-4333-8444-555555555555";
const NO_READ = [] as const;

type PartProps = Pick<ComponentPage, "pi"> & { readonly thing: Microsoft365Id; readonly readOnly: boolean };

/** The part as the Settings face draws it, on the connection held at Pi. */
function SettingsPart({ pi, thing, readOnly }: PartProps) {
	const hold = useThing(Microsoft365Kind, pi, thing, NO_READ);
	if (hold.kind !== "ready") return null;
	return <ConnectionSettings held={hold.held} readOnly={readOnly} />;
}

/** A page of the owner's; `show` draws the part, once `accounts` are there. */
async function openSettings() {
	const page = await componentPage({ as: "owner" });
	// The seeded thing of the kind.
	const thing = (await connectionId()) as Microsoft365Id;
	return {
		page,
		thing,
		show: async (readOnly = false) => {
			page.render(<SettingsPart pi={page.pi} readOnly={readOnly} thing={thing} />);
			await page.screen.findByText("Accounts");
		},
		press: async (name: string) => page.user.click(await page.screen.findByRole("button", { name })),
		type: async (label: string, text: string) => page.user.type(await page.screen.findByLabelText(label), text),
		/** The calls of `method`, their arguments. */
		sent: (method: string) =>
			page.calls.log
				.filter((call) => call.contract === Microsoft365Kind.name && call.method === method)
				.map(({ args }) => args[0]),
	};
}

/** The words of `email`'s row, once it says `text`. */
async function rowSaying(page: ComponentPage, email: string, text: string | RegExp) {
	const row = () => document.querySelector(`[data-microsoft-365-account="${email}"]`)?.textContent ?? "";
	await page.screen.findByText((_content, element) => {
		if (element?.getAttribute("data-microsoft-365-account") !== email) return false;
		return typeof text === "string" ? row().includes(text) : text.test(row());
	});
	return row();
}

describe("ConnectionSettings", () => {
	it("starts empty, and adds an account with common for no tenant", async () => {
		const { page, show, press, type, sent } = await openSettings();
		await show();
		await page.screen.findByText("No accounts yet.");
		await press("Add account…");
		await page.screen.findByText(/Microsoft Entra.*http:\/\/localhost:53134\/callback/);
		await type("Email", "Ann@Example.com");
		await type("Application (client) ID", APP);
		await press("Add");
		await rowSaying(page, ANN, "Signed out");
		assert.deepEqual(sent("addAccount"), [{ email: "Ann@Example.com", clientId: APP, tenant: "", redirectUri: "" }]);
		await page.loaded();
		assert.ok(page.screen.queryByText("No accounts yet.") === null);
		assert.ok(page.screen.queryByLabelText("Email") === null, "the sheet closed");
	});

	it("says at each field what is wrong with it, and sends nothing until all is right", async () => {
		const { page, show, press, type, sent } = await openSettings();
		await show();
		await press("Add account…");
		await type("Email", "ann");
		await type("Application (client) ID", "my app");
		await type("Directory (tenant)", "example.com/x");
		await press("Add");
		const errorOf = (label: string) => {
			const described = page.screen.getByLabelText(label).getAttribute("aria-describedby") ?? "";
			return described.split(" ").map((id) => document.getElementById(id)?.textContent ?? "");
		};
		await page.screen.findByText('"ann" is not an email address.');
		assert.ok(errorOf("Email").includes('"ann" is not an email address.'));
		assert.ok(errorOf("Application (client) ID").some((text) => text.startsWith("Copy the application (client) ID")));
		assert.ok(errorOf("Directory (tenant)").some((text) => text.startsWith("Enter a directory ID")));
		assert.deepEqual(sent("addAccount"), []);
	});

	it("says the server's refusal in the sheet, which stays", async () => {
		const { page, thing, show, press, type } = await openSettings();
		await addAccount(thing, ANN, APP, "common");
		await show();
		await rowSaying(page, ANN, "Signed out");
		await press("Add account…");
		await type("Email", ANN);
		await type("Application (client) ID", APP);
		await press("Add");
		await page.screen.findByText(`${ANN} is here already.`);
		assert.ok(page.screen.queryByLabelText("Email") !== null);
	});

	it("warns before a change that signs the account out, then signs it out", async () => {
		const { page, thing, show, press, type, sent } = await openSettings();
		await addAccount(thing, ANN, APP, "common");
		await finishSignIn(thing, ANN, APP, "common");
		await show();
		await rowSaying(page, ANN, "Signed in");
		await press(`Edit ${ANN}`);
		const save = await page.screen.findByRole("button", { name: "Save" });
		assert.ok(save.matches(":disabled, [aria-disabled=true]"), "nothing changed yet");
		assert.ok(page.screen.queryByText(/^Saving signs/) === null);
		const tenant = await page.screen.findByLabelText("Directory (tenant)");
		await page.user.click(tenant);
		await page.user.keyboard("{End}");
		for (const _letter of "common") await page.user.keyboard("{Backspace}");
		await type("Directory (tenant)", "example.com");
		await page.screen.findByText(new RegExp(`^Saving signs ${ANN} out`));
		assert.deepEqual(sent("editAccount"), []);
		await press("Save and sign out");
		await rowSaying(page, ANN, "Signed out");
		assert.deepEqual(sent("editAccount"), [{ email: ANN, tenant: "example.com" }]);
	});

	it("changes the redirect URI, naming the one to register, and leaves the account signed in", async () => {
		const { page, thing, show, press, type, sent } = await openSettings();
		await addAccount(thing, ANN, APP, "common");
		await finishSignIn(thing, ANN, APP, "common");
		await show();
		await rowSaying(page, ANN, "Signed in");
		await press(`Edit ${ANN}`);
		const input = await page.screen.findByLabelText("Redirect URI");
		assert.equal(input.getAttribute("placeholder"), "http://localhost:53134/callback");
		await type("Redirect URI", "http://localhost:8400");
		await page.screen.findByText(/where http:\/\/localhost:8400 has to be/);
		await type("Redirect URI", "?x");
		await press("Save");
		await page.screen.findByText(/^Enter http:\/\/localhost or/);
		assert.deepEqual(sent("editAccount"), []);
		await page.user.click(input);
		await page.user.keyboard("{End}{Backspace}{Backspace}");
		await type("Redirect URI", "/back");
		await page.screen.findByText(/where http:\/\/localhost:8400\/back has to be/);
		assert.ok(page.screen.queryByText(/^Saving signs/) === null);
		await press("Save");
		await page.screen.findByRole("button", { name: `Edit ${ANN}` });
		await page.loaded();
		assert.ok(page.screen.queryByText("Edit account") === null, "the sheet closed");
		assert.deepEqual(sent("editAccount"), [{ email: ANN, redirectUri: "http://localhost:8400/back" }]);
		await rowSaying(page, ANN, "Signed in");
	});

	it("asks before it removes an account", async () => {
		const { page, thing, show, press, sent } = await openSettings();
		await addAccount(thing, ANN, APP, "common");
		await finishSignIn(thing, ANN, APP, "common");
		await show();
		await rowSaying(page, ANN, "Signed in");
		await press(`Remove ${ANN}`);
		await page.screen.findByText(/its sign-in is deleted/);
		assert.deepEqual(sent("removeAccount"), []);
		await press("Remove");
		await page.screen.findByText("No accounts yet.");
		assert.deepEqual(sent("removeAccount"), [{ email: ANN }]);
	});

	it("closes the sheet of an account someone else removed", async () => {
		const { page, thing, show, press } = await openSettings();
		await addAccount(thing, ANN, APP, "common");
		await show();
		await press(`Edit ${ANN}`);
		await page.screen.findByText("Edit account");
		await removeAccount(thing, ANN);
		await page.screen.findByText("No accounts yet.");
		await page.loaded();
		assert.ok(page.screen.queryByText("Edit account") === null);
	});

	it("lets a row act while another row's call is out, and shows a sign-in done elsewhere by itself", async () => {
		const { page, thing, show, press, sent } = await openSettings();
		await addAccount(thing, ANN, APP, "common");
		await addAccount(thing, LEO, OTHER_APP, "example.com");
		await finishSignIn(thing, ANN, APP, "common");
		await show();
		await rowSaying(page, ANN, "Signed in");
		const held = page.calls.hold(Microsoft365Kind, "signOut");
		await press("Sign out");
		await held.made;
		const signIn = await page.screen.findByRole("button", { name: "Sign in" });
		assert.equal(signIn.matches(":disabled, [aria-disabled=true]"), false, "the other row is free");
		await page.user.click(signIn);
		const link = await page.screen.findByRole("link", { name: "Continue at Microsoft" });
		const address = new URL(link.getAttribute("href") ?? "");
		assert.equal(
			`${address.origin}${address.pathname}`,
			"https://login.microsoftonline.com/example.com/oauth2/v2.0/authorize",
		);
		assert.deepEqual(
			["client_id", "login_hint", "redirect_uri"].map((name) => address.searchParams.get(name)),
			[OTHER_APP, LEO, "http://localhost:53134/callback"],
		);
		assert.deepEqual(sent("startSignIn"), [{ email: LEO }]);
		await finishSignIn(thing, LEO, OTHER_APP, "example.com");
		await rowSaying(page, LEO, "Signed in");
		assert.ok(page.screen.queryByRole("link", { name: "Continue at Microsoft" }) === null);
		held.release();
		await rowSaying(page, ANN, "Signed out");
	});

	it("says a row's refusal in that row", async () => {
		const { page, thing, show, press } = await openSettings();
		await addAccount(thing, ANN, APP, "common");
		await show();
		await rowSaying(page, ANN, "Signed out");
		page.calls.refuse(Microsoft365Kind, "startSignIn", new Error("Port 53134 is in use."));
		await press("Sign in");
		const alert = await page.screen.findByRole("alert");
		assert.equal(alert.closest("[data-microsoft-365-account]")?.getAttribute("data-microsoft-365-account"), ANN);
	});

	it("shows the accounts and nothing to press where it is read only", async () => {
		const { page, thing, show } = await openSettings();
		await addAccount(thing, ANN, APP, "common");
		await finishSignIn(thing, ANN, APP, "common");
		await show(true);
		await rowSaying(page, ANN, "Signed in");
		await page.loaded();
		assert.equal(page.screen.queryAllByRole("button").length, 0);
	});
});
