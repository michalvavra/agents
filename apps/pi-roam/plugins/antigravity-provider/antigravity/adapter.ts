// What differs between ACP model providers. The core owns the ACP client, the loopback MCP bridge, the text-only and
// bridged streams, tool parking and steering, the empty-answer continuation, the transient startup retry, usage and
// session lifecycle; a provider supplies only this adapter.

import type {
	Api,
	AssistantMessageEventStream,
	Model,
	SimpleStreamOptions,
	TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import type { AgyHome } from "./agy-home.ts";
import type { AcpClientInfo, AcpSpawnSpec } from "./client.ts";

export type { AcpSpawnSpec } from "./client.ts";

/** The answer to an ACP permission request: allow a selected option, or cancel. */
export type AcpPermissionOutcome = { outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" } };

/** One select config option and the value to set on it. */
export interface AcpConfigChoice {
	readonly id: string;
	readonly value: string;
}

export interface AcpStreamOptions extends SimpleStreamOptions {
	env?: Record<string, string>;
}

/** A provider's transient startup error (for example a model catalog that is not loaded yet), retried on a fresh session. */
export interface AcpTransientPolicy {
	/** Whether the streamed text is the transient error. */
	detect(text: string): boolean;
	/** How many fresh-session retries after the first attempt. */
	maxRetries: number;
	pauseMs: number;
	/** The message reported when the retries are exhausted. */
	errorText: string;
}

/** How a prompt that ended with only thoughts and no reply is continued. */
export interface AcpEmptyAnswerPolicy {
	/** How many corrective prompts after the first attempt. */
	maxRetries: number;
	/** The corrective prompt; `refusedNative` when the prompt tried a disabled native tool. */
	nudge(refusedNative: boolean): string;
	/** The message reported when the retries are exhausted. */
	errorText: string;
}

/** A provider's deltas from the shared ACP behaviour. */
export interface AcpAdapter {
	/** The provider's name, for messages. */
	readonly name: string;
	/** ACP `clientInfo` sent on initialize. */
	readonly clientInfo: AcpClientInfo;
	/** Resolves how to run the CLI in `home` (command, args and the complete environment); throws a readable Error when missing. */
	spawn(env: Record<string, string>, home: AgyHome): AcpSpawnSpec;
	/** Told to the agent when tools are bridged: use the MCP tools, not its native ones. */
	readonly toolsNote: string;
	/** The permission outcome to answer a request with. */
	permissionOutcome(params: unknown, home: AgyHome): AcpPermissionOutcome;
	/** The model select option for a model. */
	modelOption(model: Model<Api>): AcpConfigChoice;
	/** The effort or thought select option for the reasoning level (`undefined`: none to set). */
	effortOption(model: Model<Api>, options: AcpStreamOptions): AcpConfigChoice | undefined;
	/** Transient startup-error policy. */
	readonly transient: AcpTransientPolicy;
	/** Empty-answer continuation policy. */
	readonly emptyAnswer: AcpEmptyAnswerPolicy;
}

/** One provider's streams over the ACP core. */
export interface AcpProvider {
	/** The provider's stream: bridged when tools are declared and a session id exists, else text-only. */
	stream(model: Model<Api>, context: TranscriptContext, options?: AcpStreamOptions): AssistantMessageEventStream;
}

/** The tool name of an ACP permission request (`""` when it names none). */
export function permissionToolName(params: unknown): string {
	const p = params as { toolCall?: { name?: unknown } } | null;
	return typeof p?.toolCall?.name === "string" ? p.toolCall.name : "";
}

/** Whether a permission answer allows the request (a selected option whose kind starts with `allow`). */
export function permissionAllowed(params: unknown, outcome: AcpPermissionOutcome): boolean {
	if (outcome.outcome.outcome !== "selected") return false;
	const selected = outcome.outcome.optionId;
	const p = params as { options?: unknown } | null;
	if (!Array.isArray(p?.options)) return false;
	for (const option of p.options) {
		const o = option as { optionId?: unknown; kind?: unknown } | null;
		if (typeof o?.optionId === "string" && o.optionId === selected)
			return typeof o.kind === "string" && o.kind.startsWith("allow");
	}
	return false;
}

/** Whether `params` offers a permission option whose kind starts with `prefix` (an allow, a reject). */
export function permissionOption(
	params: unknown,
	test: (kind: string) => boolean,
): { optionId: string; kind: string } | undefined {
	const p = params as { options?: unknown } | null;
	if (!Array.isArray(p?.options)) return undefined;
	for (const option of p.options) {
		const o = option as { optionId?: unknown; kind?: unknown } | null;
		if (typeof o?.optionId === "string" && typeof o?.kind === "string" && test(o.kind))
			return { optionId: o.optionId, kind: o.kind };
	}
	return undefined;
}

/** Refuses a permission request: a reject option, else cancel (which ends the agent's turn). */
export function refusedPermission(params: unknown): AcpPermissionOutcome {
	const reject =
		permissionOption(params, (kind) => kind === "reject_once") ??
		permissionOption(params, (kind) => kind.startsWith("reject"));
	if (reject !== undefined) return { outcome: { outcome: "selected", optionId: reject.optionId } };
	return { outcome: { outcome: "cancelled" } };
}
