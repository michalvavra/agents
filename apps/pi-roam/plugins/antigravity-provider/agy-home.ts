// The private folder one `agy acp` process runs in, instead of the person's ~/.gemini: their permission rules, MCP
// servers, hooks and skills would act without Pi Roam's approvals. The login is in the system keychain, so it still
// applies. Removed with the process, and with it the copy of the conversation agy keeps there.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The name agy knows Pi Roam's MCP server by. */
export const BRIDGE_SERVER = "pi_roam";

/** Pi Roam's MCP server, as agy's config names it. */
export type AgyBridgeConfig = {
	readonly url: string;
	readonly headers: Readonly<Record<string, string>>;
	/** The names of the tools it serves. */
	readonly tools: readonly string[];
};

/** One agy process's private folder. */
export type AgyHome = {
	/** The empty folder agy takes for its workspace. */
	readonly workspace: string;
	/** agy's own data folder (`--gemini-dir`). */
	readonly data: string;
	/** Removes it with everything in it. Never throws. */
	remove(): void;
};

/** What agy refuses by itself, so the model goes on; a permission request Pi Roam refuses can end agy's turn. */
const DENIED_NATIVE_TOOLS = ["command(*)", "write_file(*)", "read_url(*)", "execute_url(*)"];

/** What agy asks for each time. Unasked it reads the whole temporary folder, with the other sessions' private folders. */
const ASKED_NATIVE_TOOLS = ["read_file(*)"];

/** Writes a config file only its owner can read: the MCP config holds the bridge's token. */
function writePrivateJson(file: string, value: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
}

function bridgeConfigEntry({ url, headers, tools }: AgyBridgeConfig) {
	return {
		serverUrl: url,
		headers,
		// No limit: a tool may wait for a person's approval. agy's own limit is 180 seconds.
		timeoutSeconds: -1,
		// Eager: agy gives the model each tool itself, instead of a file to read its schema from.
		tools: Object.fromEntries(tools.map((name) => [name, { eager: true, background: "off" }])),
	};
}

/** Makes a private folder, with Pi Roam's tools in its MCP config when there is a bridge to them. */
export function makeAgyHome(bridge?: AgyBridgeConfig): AgyHome {
	// The real path: agy resolves links, and a permission request then names the resolved one.
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-antigravity-")));
	const workspace = path.join(root, "workspace");
	const data = path.join(root, "data");
	fs.mkdirSync(workspace);
	writePrivateJson(path.join(data, "antigravity-cli", "settings.json"), {
		allowNonWorkspaceAccess: false,
		permissions: { deny: DENIED_NATIVE_TOOLS, ask: ASKED_NATIVE_TOOLS },
	});
	writePrivateJson(path.join(data, "config", "mcp_config.json"), {
		mcpServers: bridge === undefined ? {} : { [BRIDGE_SERVER]: bridgeConfigEntry(bridge) },
	});
	return {
		workspace,
		data,
		remove: () => {
			try {
				fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
			} catch {
				// Best effort: the system empties its temporary folder.
			}
		},
	};
}
