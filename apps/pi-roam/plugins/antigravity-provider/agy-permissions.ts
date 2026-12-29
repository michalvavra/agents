// What agy may do when it asks (`session/request_permission`). It fails closed: only Pi Roam's own tools, for which Pi
// Roam asks approval itself, and reads inside agy's private data folder are allowed; everything else is refused.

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

/** Whether a call reads agy's own data: agy saves a long tool result there, for the model to read on. */
function readsOwnData(name: unknown, args: Readonly<Record<string, unknown>>, home: AgyHome): boolean {
	if (name !== "read_file" || typeof args.Path !== "string") return false;
	const inside = path.relative(home.data, path.resolve(home.workspace, args.Path));
	return inside !== "" && !inside.startsWith("..") && !path.isAbsolute(inside);
}

/** Decides a permission request of the agy that runs in `home`. */
export function decideAgyPermission(params: unknown, home: AgyHome): AgyPermissionDecision {
	const call = fieldsOf(fieldsOf(params).toolCall);
	const args = fieldsOf(call.args ?? call.rawInput);
	if (callsPiRoam(call.name, args) || readsOwnData(call.name, args, home)) {
		// Only for this once: an "always" would let later calls pass unseen.
		const answer = selectOption(params, (kind) => kind === "allow_once");
		if (answer !== undefined) return { kind: "allowed", answer };
	}
	return refuseAgyPermission(params);
}
