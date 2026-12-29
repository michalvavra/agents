// The pi-ai functions and plugin files supplied by Roam's server or worker host.
// Keeping these behind one boundary prevents a plugin facet from bundling a second pi-ai with dynamic imports.

import type * as PiAi from "@earendil-works/pi-ai";
import type { Api, Model } from "@earendil-works/pi-ai";

/** The host-owned pi-ai functions used by the Claude Code transport, plus its helper MCP path. */
export type ClaudeCodePiAiRuntime = Pick<
	typeof PiAi,
	| "calculateCost"
	| "collapseSystemMessages"
	| "createAssistantMessageEventStream"
	| "createProvider"
	| "getCurrentSystemPrompt"
	| "getCurrentTools"
	| "getDeclaredTools"
	| "getInitialSystemMessage"
	| "getSystemMessageText"
	| "hasToolRedefinitions"
	| "renderSystemMessageUpdate"
> & {
	readonly builtinAnthropicModels: Readonly<Record<string, Model<Api>>>;
	readonly inertMcpPath: string;
};

let runtimePromise: Promise<ClaudeCodePiAiRuntime> | undefined;
let currentRuntime: ClaudeCodePiAiRuntime | undefined;
let runtimeGeneration = 0;

/** Supplies the host's pi-ai runtime; asynchronous provider loading is shared by every transport call. */
export function configureClaudeCodeRuntime(runtime: ClaudeCodePiAiRuntime | PromiseLike<ClaudeCodePiAiRuntime>): void {
	const generation = ++runtimeGeneration;
	currentRuntime = undefined;
	runtimePromise = Promise.resolve(runtime);
	void runtimePromise.then(
		(value) => {
			if (generation === runtimeGeneration) currentRuntime = value;
		},
		() => {},
	);
}

/** Waits for the host's pi-ai runtime and helper files. */
export function claudeCodeRuntime(): Promise<ClaudeCodePiAiRuntime> {
	if (runtimePromise === undefined) {
		throw new Error("claude-code: the host runtime has not been configured");
	}
	return runtimePromise;
}

/** The host runtime once initialization finished; call after `claudeCodeRuntime()` or catalog preparation. */
export function claudeCodeRuntimeNow(): ClaudeCodePiAiRuntime {
	if (currentRuntime === undefined) {
		throw new Error("claude-code: the host runtime is still loading");
	}
	return currentRuntime;
}
