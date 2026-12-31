// An apply of the plugin's own edit on a whole test server: a page that is open, a client over a link, hears the CLI's new
// status. A turn under way is in `plugin-apply.process.ts`.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { it } from "node:test";
import { until } from "@earendil-works/pi-roam/v1";
import { within } from "@earendil-works/pi-roam/v1/testing";
import { ClaudeCodeProviderKind } from "../contract.ts";
import { setTestEnvironment } from "./claude-fixture.ts";
import { appliedServer, asOwner, assertNoFailure, seededProvider } from "./provider-server.ts";

it("tells an open page the CLI's login after a start, and after an apply", async (t) => {
	const { server, apply } = await appliedServer(t);
	const provider = await seededProvider(server);
	const login = (email: string) => ({ FAKE_STATUS: JSON.stringify({ loggedIn: true, email }) });
	await asOwner(server, async (ctx) => {
		const { cliStatus } = await ctx.get(ClaudeCodeProviderKind.contract, provider);
		await until(cliStatus, ({ loggedIn }) => loggedIn, within("the first check", ctx));
		setTestEnvironment(t, login("bea@example.com"));
		await apply("server.ts");
		const status = await until(cliStatus, ({ account }) => account !== undefined, within("the next check", ctx));
		assert.equal(status.account, "bea@example.com");
	});
	assertNoFailure(server);
});
