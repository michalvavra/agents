// What agy may do when it asks, in the private folder it runs in: pure decisions over a real folder's paths.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { makeAgyHome } from "../agy-home.ts";
import { decideAgyPermission, refuseAgyPermission } from "../agy-permissions.ts";

const OPTIONS = [
	{ optionId: "always", kind: "allow_always" },
	{ optionId: "allow", kind: "allow_once" },
	{ optionId: "deny", kind: "reject_once" },
];

describe("a permission request", () => {
	it("is allowed for Pi Roam's tools and agy's own data, once, and refused for all else", (t) => {
		const home = makeAgyHome();
		t.after(() => home.remove());
		const ask = (name: string, args: object) => {
			const { outcome } = decideAgyPermission({ toolCall: { name, args }, options: OPTIONS }, home).answer;
			return outcome.outcome === "selected" ? outcome.optionId : outcome.outcome;
		};
		assert.equal(ask("mcp_pi_roam_read", {}), "allow");
		assert.equal(ask("call_mcp_tool", { ServerName: "pi_roam" }), "allow");
		assert.equal(ask("call_mcp_tool", { ServerName: "betterstack" }), "deny");
		assert.equal(ask("run_command", { CommandLine: "echo pi_roam" }), "deny");
		assert.equal(ask("read_file", { Path: path.join(home.data, "brain/output.txt") }), "allow");
		assert.equal(ask("read_file", { Path: path.join(home.data, "../../secret") }), "deny");
		assert.equal(ask("read_file", { Path: home.data }), "deny");
		assert.equal(ask("read_file", { Path: "/etc/hosts" }), "deny");
	});

	it("is never allowed for longer than once", (t) => {
		const home = makeAgyHome();
		t.after(() => home.remove());
		const options = OPTIONS.filter(({ kind }) => kind !== "allow_once");
		const request = { toolCall: { name: "mcp_pi_roam_read" }, options };
		assert.deepEqual(decideAgyPermission(request, home), {
			kind: "refused",
			answer: { outcome: { outcome: "selected", optionId: "deny" } },
		});
	});

	it("is refused with any reject option, and cancelled without one or when it makes no sense", () => {
		const refused = (options: unknown) => refuseAgyPermission({ options }).answer.outcome;
		const always = { optionId: "never", kind: "reject_always" };
		assert.deepEqual(refused([OPTIONS[1], always]), { outcome: "selected", optionId: "never" });
		assert.deepEqual(refused([OPTIONS[1]]), { outcome: "cancelled" });
		assert.deepEqual(refused("all"), { outcome: "cancelled" });
		assert.deepEqual(refuseAgyPermission(null).answer.outcome, { outcome: "cancelled" });
	});
});

describe("agy's private folder", () => {
	it("denies agy's own tools, names only Pi Roam's server, and only its owner reads it", (t) => {
		const bridge = { url: "http://127.0.0.1:1/mcp/a", headers: { "x-pi-roam-token": "a" }, tools: ["read"] };
		const home = makeAgyHome(bridge);
		t.after(() => home.remove());
		const settings = path.join(home.data, "antigravity-cli/settings.json");
		const mcp = path.join(home.data, "config/mcp_config.json");
		assert.deepEqual(JSON.parse(fs.readFileSync(settings, "utf8")), {
			allowNonWorkspaceAccess: false,
			permissions: { deny: ["command(*)", "write_file(*)", "read_url(*)", "execute_url(*)"] },
		});
		assert.deepEqual(JSON.parse(fs.readFileSync(mcp, "utf8")), {
			mcpServers: {
				pi_roam: {
					serverUrl: bridge.url,
					headers: bridge.headers,
					timeoutSeconds: -1,
					tools: { read: { eager: true, background: "off" } },
				},
			},
		});
		if (process.platform === "win32") return;
		for (const file of [settings, mcp]) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
		home.remove();
		assert.equal(fs.existsSync(home.data), false);
	});
});
