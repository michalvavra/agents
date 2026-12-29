// Direct pi-ai runtime for tests outside Roam's plugin sandbox.

import { fileURLToPath } from "node:url";
import * as piAi from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { claudeCodeFallbackModels } from "../claude-code/claude-code-model-catalog.ts";
import { configureClaudeCodeRuntime } from "../claude-code/claude-code-runtime.ts";

configureClaudeCodeRuntime({
	...piAi,
	builtinAnthropicModels: Object.fromEntries(getBuiltinModels("anthropic").map((model) => [model.id, model])),
	inertMcpPath: fileURLToPath(new URL("../claude-code/claude-code-inert-mcp.mjs", import.meta.url)),
});

/** Resolves after the fallback catalog and direct test runtime are ready. */
export const claudeCodeTestRuntimeReady = claudeCodeFallbackModels();
