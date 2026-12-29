// The private folder one `agy acp` process runs in, instead of the person's ~/.gemini: their permission rules, MCP
// servers, hooks and skills would act without Pi Roam's approvals. The login is in the system keychain, so it still
// applies. Removed with the process, and with it the copy of the conversation agy keeps there.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The name agy knows Pi Roam's MCP server by. */
export const BRIDGE_SERVER = "pi_roam";

/** Pi Roam's MCP server, as agy's config names it. */
export type AgyBridge = {
	readonly url: string;
	readonly headers: Readonly<Record<string, string>>;
	readonly tools: readonly string[];
};

/** One agy process's private folder. */
export type AgyHome = {
	/** The empty folder agy takes for its workspace. */
	readonly workspace: string;
	/** agy's own data folder (`--gemini-dir`). */
	readonly data: string;
	remove(): void;
};

/** What agy refuses by itself, so the model goes on; a permission request Pi Roam refuses ends agy's turn. */
const DENIED = ["command(*)", "write_file(*)", "read_url(*)", "execute_url(*)"];

function writeJson(file: string, value: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
}

/** The MCP config entry of `bridge`. */
function bridgeEntry({ url, headers, tools }: AgyBridge) {
	return {
		serverUrl: url,
		headers,
		// No limit: a tool may wait for a person's approval. agy's own limit is 180 seconds.
		timeoutSeconds: -1,
		// Eager: agy gives the model each tool itself, instead of a file to read its schema from.
		tools: Object.fromEntries(tools.map((name) => [name, { eager: true, background: "off" }])),
	};
}

/** Makes a private folder, with Pi Roam's tools in its MCP config when there are any. */
export function makeAgyHome(bridge?: AgyBridge): AgyHome {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-antigravity-")));
	const workspace = path.join(root, "workspace");
	const data = path.join(root, "data");
	fs.mkdirSync(workspace);
	writeJson(path.join(data, "antigravity-cli", "settings.json"), {
		allowNonWorkspaceAccess: false,
		permissions: { deny: DENIED },
	});
	writeJson(path.join(data, "config", "mcp_config.json"), {
		mcpServers: bridge === undefined ? {} : { [BRIDGE_SERVER]: bridgeEntry(bridge) },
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
