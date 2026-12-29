/**
 * MCP Extended Extension
 *
 * Adds MCP features that pi's built-in MCP support lacks:
 *
 * - Skills over MCP (mcp-skills.ts): skills that servers serve as `skill://` resources, such as
 *   Cloudflare's, load as normal pi skills. Linked files are cached; others download on first read.
 * - Elicitation (mcp-elicitation.ts): servers can ask the user for input in the middle of a tool call,
 *   with a form or by opening a page in the browser, for example to confirm a destructive action.
 *
 * Servers come from pi's own MCP configuration (`mcp.json`, trusted project `.pi/mcp.json`, and
 * extension registrations), and connections reuse pi's MCP sign-ins.
 *
 * Commands: `/mcp-extended` shows status; `/mcp-extended sync` syncs skills now and reloads.
 *
 * Usage:
 *   pi --extension apps/pi-coding-agent/extensions/mcp-extended
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { registerMcpElicitation } from "./mcp-elicitation.ts";
import { createMcpExtendedRuntime } from "./mcp-extended-runtime.ts";
import { registerMcpSkills, waitForMcpSkillTokenSaves } from "./mcp-skills.ts";

const MCP_EXTENDED_COMMAND_OPTIONS = [
	{ value: "sync", label: "sync", description: "Sync skills from every server now and reload" },
];

export default function mcpExtendedExtension(pi: ExtensionAPI) {
	const runtime = createMcpExtendedRuntime(pi);
	const skills = registerMcpSkills(pi, runtime);
	// Patch pi's MCP client while the extension loads, before pi connects its servers.
	const elicitation = registerMcpElicitation(pi, runtime);

	pi.on("session_shutdown", async () => {
		await runtime.stop();
		// Not capped: a refreshed token that is not saved loses the grant for pi's own connection too.
		await waitForMcpSkillTokenSaves();
	});

	pi.registerCommand("mcp-extended", {
		description: "Show MCP skills and elicitation status; `/mcp-extended sync` syncs skills now and reloads",
		getArgumentCompletions: (prefix: string) => {
			const typed = prefix.trimStart();
			if (/\s/.test(typed)) return null;
			const matches = MCP_EXTENDED_COMMAND_OPTIONS.filter((option) => option.value.startsWith(typed));
			return matches.length > 0 ? matches : null;
		},
		handler: async (args, ctx) => {
			const command = args.trim();
			if (command === "sync") {
				runtime.notify(ctx, "MCP skills: syncing…");
				const failures = await skills.syncAll(ctx);
				if (runtime.shutdown.aborted) return;
				if (failures.length > 0) {
					runtime.notify(ctx, `MCP skills: some servers failed:\n${failures.join("\n")}`, "warning");
				}
				await ctx.reload();
				return;
			}
			if (command) {
				runtime.notify(ctx, "Usage: /mcp-extended [sync]", "warning");
				return;
			}
			const skillLines = skills.statusLines(ctx);
			const lines = [
				elicitation.statusLine(),
				"",
				"Skills:",
				...(skillLines.length > 0 ? skillLines : ["no HTTP MCP servers configured"]),
			];
			runtime.notify(ctx, lines.join("\n"));
		},
	});
}
