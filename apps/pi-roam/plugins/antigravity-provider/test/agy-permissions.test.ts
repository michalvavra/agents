// What agy may do when it asks, in the private folder it runs in: decisions over a real folder's paths.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { makeAgyHome } from "../agy-home.ts";
import { decideAgyPermission, refuseAgyPermission } from "../agy-permissions.ts";

const OPTIONS = [
	{ optionId: "always", kind: "allow_always" },
	{ optionId: "allow", kind: "allow_once" },
	{ optionId: "deny", kind: "reject_once" },
];

/** A private folder with one tool result agy saved; `ask` answers with the option chosen for a call. */
function permissionCase(t: TestContext) {
	const home = makeAgyHome();
	t.after(() => home.remove());
	const steps = path.join(home.data, "antigravity-cli/brain/5a5e52d5/.system_generated/steps");
	const saved = path.join(steps, "2/output.txt");
	fs.mkdirSync(path.dirname(saved), { recursive: true });
	fs.writeFileSync(saved, "papaya");
	const ask = (name: string, args: object) => {
		const { outcome } = decideAgyPermission({ toolCall: { name, args }, options: OPTIONS }, home).answer;
		return outcome.outcome === "selected" ? outcome.optionId : outcome.outcome;
	};
	return { home, steps, saved, ask, read: (file: string) => ask("read_file", { Path: file }) };
}

describe("a permission request", () => {
	it("is allowed for Pi Roam's tools, once, and refused for agy's own", (t) => {
		const { ask, saved } = permissionCase(t);
		assert.equal(ask("mcp_pi_roam_read", {}), "allow");
		assert.equal(ask("call_mcp_tool", { ServerName: "pi_roam" }), "allow");
		assert.equal(ask("call_mcp_tool", { ServerName: "betterstack" }), "deny");
		assert.equal(ask("run_command", { CommandLine: "echo pi_roam" }), "deny");
		assert.equal(ask("view_file", { Path: saved }), "deny");
	});

	it("is allowed to read a tool result agy saved, and nothing else of its folder or beside it", (t) => {
		const { home, steps, saved, read } = permissionCase(t);
		assert.equal(read(saved), "allow");
		const session = path.join(steps, "../..");
		const others = [
			path.join(home.data, "config/mcp_config.json"),
			path.join(home.data, "antigravity-cli/settings.json"),
			path.join(session, "notes.txt"),
			path.join(session, ".system_generated/logs/transcript.jsonl"),
			path.join(home.workspace, "file.txt"),
			path.join(home.data, "../beside.txt"),
		];
		for (const file of others) {
			fs.mkdirSync(path.dirname(file), { recursive: true });
			if (!fs.existsSync(file)) fs.writeFileSync(file, "x");
			assert.equal(read(file), "deny", file);
		}
		for (const file of [steps, home.data, "/etc/hosts", path.join(steps, "9/missing.txt")]) {
			assert.equal(read(file), "deny", file);
		}
		// Another agy's results are as private as its config.
		assert.equal(read(permissionCase(t).saved), "deny");
	});

	it("goes by where a path leads: through dots, links and another case", (t) => {
		const { home, steps, saved, read } = permissionCase(t);
		const config = path.join(home.data, "config/mcp_config.json");
		assert.equal(read(`${steps}/2/../../../../../../config/mcp_config.json`), "deny");
		assert.equal(read("../data/config/mcp_config.json"), "deny");
		fs.symlinkSync(config, path.join(steps, "2/link.txt"));
		fs.symlinkSync(path.dirname(config), path.join(steps, "3"));
		assert.equal(read(path.join(steps, "2/link.txt")), "deny");
		assert.equal(read(path.join(steps, "3/mcp_config.json")), "deny");
		// Where case doesn't matter, these are the same files; elsewhere they are none.
		assert.equal(read(path.join(home.data, "CONFIG/mcp_config.json")), "deny");
		const upperCase = saved.replace("output.txt", "OUTPUT.TXT");
		assert.equal(read(upperCase), fs.existsSync(upperCase) ? "allow" : "deny");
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
	it("denies agy's own tools, has it ask for every read, names only Pi Roam's server, and only its owner reads it", (t) => {
		const bridge = { url: "http://127.0.0.1:1/mcp/a", headers: { "x-pi-roam-token": "a" }, tools: ["read"] };
		const home = makeAgyHome(bridge);
		t.after(() => home.remove());
		const settings = path.join(home.data, "antigravity-cli/settings.json");
		const mcp = path.join(home.data, "config/mcp_config.json");
		assert.deepEqual(JSON.parse(fs.readFileSync(settings, "utf8")), {
			allowNonWorkspaceAccess: false,
			permissions: { deny: ["command(*)", "write_file(*)", "read_url(*)", "execute_url(*)"], ask: ["read_file(*)"] },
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
