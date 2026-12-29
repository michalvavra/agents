// Supplies the session worker host's own pi-ai instance and plugin files to the shared Claude Code transport.

import { pluginFile } from "@earendil-works/chord/plugins";
import * as piAi from "@earendil-works/pi-roam/v1/worker";
import { configureClaudeCodeRuntime } from "./claude-code/claude-code-runtime.ts";

const runtime = piAi.loadProvider("anthropic").then((provider) => {
	if (provider === undefined) throw new Error("claude-code: Roam has no Anthropic provider");
	return {
		...piAi,
		builtinAnthropicModels: Object.fromEntries(provider.getModels().map((model) => [model.id, model])),
		inertMcpPath: pluginFile("claude-code/claude-code-inert-mcp.mjs"),
	};
});
configureClaudeCodeRuntime(runtime);
