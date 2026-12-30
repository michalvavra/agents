// What agy may do when it asks (`session/request_permission`). It fails closed: only Pi Roam's own tools, for which Pi
// Roam asks approval itself, and reads of the tool results agy saved are allowed; everything else is refused. agy asks for
// every read, because its settings say so (agy-home.ts).

import fs from "node:fs";
import path from "node:path";
import { fieldsOf } from "./acp-updates.ts";
import { type AgyHome, BRIDGE_SERVER } from "./agy-home.ts";

/** The answer to a permission request, as ACP has it: one of the offered options, or cancel. */
export type AcpPermissionAnswer = {
	readonly outcome: { readonly outcome: "selected"; readonly optionId: string } | { readonly outcome: "cancelled" };
};

/** What was decided, with the answer that says so. */
export type AgyPermissionDecision = {
	readonly kind: "allowed" | "refused";
	readonly answer: AcpPermissionAnswer;
};

/** The first offered option whose kind passes `test`, selected. */
function selectOption(params: unknown, test: (kind: string) => boolean): AcpPermissionAnswer | undefined {
	const { options } = fieldsOf(params);
	if (!Array.isArray(options)) return undefined;
	for (const option of options) {
		const { optionId, kind } = fieldsOf(option);
		if (typeof optionId === "string" && typeof kind === "string" && test(kind)) {
			return { outcome: { outcome: "selected", optionId } };
		}
	}
	return undefined;
}

/** Refuses a request for this once, else with any reject option, else by cancelling (which ends agy's turn). */
export function refuseAgyPermission(params: unknown): AgyPermissionDecision {
	const answer = selectOption(params, (kind) => kind === "reject_once") ??
		selectOption(params, (kind) => kind.startsWith("reject")) ?? { outcome: { outcome: "cancelled" } };
	return { kind: "refused", answer };
}

/** Whether a call is one of Pi Roam's tools: by its own name, or through agy's `call_mcp_tool`. */
function callsPiRoam(name: unknown, args: Readonly<Record<string, unknown>>): boolean {
	if (name === "call_mcp_tool") return args.ServerName === BRIDGE_SERVER;
	return typeof name === "string" && name.startsWith(`mcp_${BRIDGE_SERVER}_`);
}

/** Where agy saves a long tool result, below its data folder: `antigravity-cli/brain/<session>/.system_generated/steps`. */
const SAVED_RESULT = /^antigravity-cli\/brain\/[^/]+\/\.system_generated\/steps\/./;

/**
 * Whether a call reads a tool result agy saved, for the model to read on. Nothing else of agy's folder: its config holds
 * the tool bridge's token. The file system says where the path leads, links followed and names spelled as on the disk:
 * where case doesn't matter, `CONFIG` is the config too.
 */
function readsSavedResult(name: unknown, args: Readonly<Record<string, unknown>>, home: AgyHome): boolean {
	if (name !== "read_file" || typeof args.Path !== "string" || !path.isAbsolute(args.Path)) return false;
	try {
		const inside = path.relative(fs.realpathSync.native(home.data), fs.realpathSync.native(args.Path));
		return SAVED_RESULT.test(inside.split(path.sep).join("/"));
	} catch {
		// Nothing is there to read.
		return false;
	}
}

/** Decides a permission request of the agy that runs in `home`. */
export function decideAgyPermission(params: unknown, home: AgyHome): AgyPermissionDecision {
	const call = fieldsOf(fieldsOf(params).toolCall);
	const args = fieldsOf(call.args ?? call.rawInput);
	if (callsPiRoam(call.name, args) || readsSavedResult(call.name, args, home)) {
		// Only for this once: an "always" would let later calls pass unseen.
		const answer = selectOption(params, (kind) => kind === "allow_once");
		if (answer !== undefined) return { kind: "allowed", answer };
	}
	return refuseAgyPermission(params);
}
