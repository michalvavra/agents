// The Antigravity provider's adapter over the ACP transport: how to launch `agy acp`, its model and thinking options,
// what it may do, and how its known failures are retried.

import path from "node:path";
import {
	type AcpAdapter,
	type AcpPermissionOutcome,
	permissionOption,
	permissionToolName,
	refusedPermission,
} from "./adapter.ts";
import { agyEnvironment, findAgy } from "./agy-cli.ts";
import { type AgyHome, BRIDGE_SERVER } from "./agy-home.ts";

/** The arguments of a permission request's tool call. */
function toolArguments(params: unknown): Record<string, unknown> {
	const call = (params as { toolCall?: { args?: unknown; rawInput?: unknown } } | null)?.toolCall;
	const args = call?.args ?? call?.rawInput;
	return typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {};
}

/** Whether a permission request is for one of Pi Roam's tools: by its own name, or through agy's `call_mcp_tool`. */
export function isBridgeRequest(params: unknown): boolean {
	const name = permissionToolName(params);
	if (name === "call_mcp_tool") return toolArguments(params).ServerName === BRIDGE_SERVER;
	return name.startsWith(`mcp_${BRIDGE_SERVER}_`);
}

/** Whether a permission request reads agy's own data: it saves a long tool result there, for the model to read on. */
function readsOwnData(params: unknown, home: AgyHome): boolean {
	const file = toolArguments(params).Path;
	if (permissionToolName(params) !== "read_file" || typeof file !== "string") return false;
	const inside = path.relative(home.data, path.resolve(home.workspace, file));
	return inside !== "" && !inside.startsWith("..") && !path.isAbsolute(inside);
}

/** Allows Pi Roam's tools, for which Pi Roam itself asks approval, and agy's own data; refuses everything else. */
export function agyPermission(params: unknown, home: AgyHome): AcpPermissionOutcome {
	const allow = permissionOption(params, (kind) => kind === "allow_once");
	if (allow !== undefined && (isBridgeRequest(params) || readsOwnData(params, home))) {
		return { outcome: { outcome: "selected", optionId: allow.optionId } };
	}
	return refusedPermission(params);
}

/** The Antigravity provider's adapter over the ACP transport. */
export const agyAdapter: AcpAdapter = {
	name: "Antigravity",
	clientInfo: { name: "pi-roam", version: "0.1.0" },
	spawn(env, home) {
		const merged = { ...process.env, ...env };
		const command = findAgy(merged);
		if (command === undefined) throw new Error("The Antigravity CLI (agy) was not found.");
		return { command, args: ["acp", "--gemini-dir", home.data], env: agyEnvironment(merged) };
	},
	toolsNote: `\n\nTools: use only the tools of the ${BRIDGE_SERVER} MCP server. Your native file, shell, browser and web tools are disabled here and calls to them are refused. The user's files are reachable only through the ${BRIDGE_SERVER} tools, not in your workspace folder. One exception: when a tool's output was truncated and saved to a file, read the rest of that file with your native read_file.`,
	permissionOutcome: agyPermission,
	modelOption: (model) => ({ id: "model", value: model.id }),
	effortOption: (model, options) => {
		const level = options.reasoning === undefined ? undefined : model.thinkingLevelMap?.[options.reasoning];
		return typeof level === "string" ? { id: "thought_level", value: level } : undefined;
	},
	// agy can answer that its model catalog is not loaded yet (a network hiccup at startup): retry on a fresh session.
	transient: {
		detect: (text) => text.includes("plan model not specified") || text.includes("failed to construct executor"),
		maxRetries: 2,
		pauseMs: 2000,
		errorText: "Antigravity could not load its model catalog.",
	},
	emptyAnswer: {
		maxRetries: 2,
		nudge: (refusedNative) =>
			refusedNative
				? `Your previous turn ended because it used a native tool, which is disabled here. Use only the ${BRIDGE_SERVER} MCP tools for files, shell and other work, and go on with the task.`
				: `Your previous turn ended without a reply. Reply to the last message now; call a ${BRIDGE_SERVER} tool first if you need to act. Do not repeat tool calls that already succeeded.`,
		errorText: "Antigravity ended the turn without an answer. Send the message again.",
	},
};
