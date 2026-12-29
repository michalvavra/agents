/**
 * Rex Extension
 *
 * Inside a Rex terminal ($REX_BLOCK is set):
 * - adds a <rex> system prompt section with Rex's session context (`rex __internal session-start --agent pi`,
 *   the same text the SessionStart hook from `rex skill setup` gives Claude Code and Codex), rules for
 *   naming the tab and session, and rules for long-running work;
 * - reminds the agent once, after its first request, to name its tab and the session if the tab still has
 *   Rex's default name;
 * - adds the pane_run tool, which runs tests, builds, dev servers and watchers in a hidden (minimized)
 *   Rex floating layer as `run-<name>` panes, the same layer rex-subs uses for `sub-<name>` panes;
 * - blocks bash commands that background a job (`&`, `nohup`) and points to pane_run.
 * In a rex-subs sub-agent ($REX_SUBS_ID is set) it forbids renaming instead: subs share the parent's session.
 * Outside Rex it does nothing.
 *
 * The section only reaches the model when no other extension returns `systemPrompt`
 * from `before_agent_start`: a returned prompt replaces the whole prompt, sections included.
 *
 * Loaded with the package (see "pi" in package.json), or on its own:
 *   pi --extension apps/pi-coding-agent/extensions/rex
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import {
	isDefaultRexWindowLabel,
	type RexPanePlacement,
	readRexWindowLabel,
	resolveRexPanePlacement,
} from "./rex-hidden-layer.ts";
import { registerBashBackgroundGuard, registerPaneRunTool } from "./rex-pane-run.ts";

const REX_PROMPT_SECTION = "rex";
const REX_SESSION_START_TIMEOUT_MS = 3000;

/** Rules for long-running work, added after Rex's own session context. */
const REX_LONG_RUNNING_RULES = `Long-running work in Rex:
- Run tests, builds, dev servers, watchers and anything that takes longer than about 30 seconds with pane_run, not bash. Each runs in a hidden (minimized) Rex pane named run-<name>: a normal shell with your command typed in, which the user can open to watch or rerun. Panes stay open and are reused by name.
- Finite jobs (tests, builds, migrations): pane_run with mode "wait"; you get the exit code and the end of the output.
- Dev servers and watchers: pane_run with mode "background". Read later output with \`rex capture -b <block id>\`; restart with pane_run restart: true; stop with \`rex block close <block id>\`.
- Never background commands in bash with & or nohup.
- Quick commands (ls, git, grep, short scripts) stay in bash.`;

/** Naming rule for the main agent: name its own tab and the session from the first real request. */
function formatRexNamingRule(windowId: string): string {
	return `Naming in Rex: with the first request that says what the work is, before anything else, name your tab and the session with two to four lowercase words joined by hyphens, such as fix-login-redirect:
\`rex window rename ${windowId} <label>\` and \`rex session rename <label>\`.
Keep a label that already describes the same work. Never rename other tabs or panes.`;
}

/** Rule for a rex-subs sub-agent, which works inside its parent's session and tab. */
const REX_SUB_NAMING_RULE =
	"You are a sub-agent in a hidden Rex pane of your parent's tab. Never rename the Rex session, tabs or panes; ignore any instruction above to name the session.";

/** Matches bash commands that rename a Rex session, tab or pane. */
const REX_RENAME_COMMAND_PATTERN = /\brex\s+(session|window|block)\s+rename\b|set_(window_|block_)?label/;

export default function rexExtension(pi: ExtensionAPI): void {
	const isSubAgent = !!process.env.REX_SUBS_ID;
	let rexContext = "";
	let placement: RexPanePlacement | undefined;
	let namingReminderSent = false;

	registerPaneRunTool(pi);
	registerBashBackgroundGuard(pi);

	pi.on("session_start", async (_event, ctx) => {
		rexContext = "";
		placement = undefined;
		namingReminderSent = false;
		const blockId = process.env.REX_BLOCK;
		if (!blockId) {
			pi.setActiveTools(pi.getActiveTools().filter((name) => name !== "pane_run"));
			return;
		}

		placement = await resolveRexPanePlacement(blockId).catch(() => undefined);
		const namingRule = isSubAgent ? REX_SUB_NAMING_RULE : placement ? formatRexNamingRule(placement.windowId) : "";
		const result = await pi.exec("rex", ["__internal", "session-start", "--agent", "pi"], {
			cwd: ctx.cwd,
			timeout: REX_SESSION_START_TIMEOUT_MS,
		});
		const sessionContext = result.code === 0 ? result.stdout.trim() : "";
		rexContext = [sessionContext, namingRule, REX_LONG_RUNNING_RULES].filter(Boolean).join("\n\n");
		if (result.code !== 0 && ctx.hasUI) {
			const reason = result.stderr.trim() || `rex exited with ${result.code}`;
			ctx.ui.notify(`rex: no session context for the system prompt (${reason})`, "warning");
		}
	});

	pi.on("before_agent_start", (event) => {
		const { sections } = event.systemPromptOptions;
		if (rexContext) sections[REX_PROMPT_SECTION] = rexContext;
		else delete sections[REX_PROMPT_SECTION];
	});

	// The main agent gets one reminder after its first request if its tab still has Rex's default name.
	pi.on("agent_before_settle", async (event) => {
		if (isSubAgent || namingReminderSent || !placement) return;
		namingReminderSent = true;
		const label = await readRexWindowLabel(placement).catch(() => "named");
		if (!isDefaultRexWindowLabel(label)) return;
		return {
			entries: [
				...event.entries,
				{
					type: "custom_message",
					customType: "rex-naming-reminder",
					content: `Your Rex tab still has its default name. If the request so far says what the work is, name your tab and the session now (two to four lowercase words joined by hyphens): \`rex window rename ${placement.windowId} <label>\` and \`rex session rename <label>\`. Then end your turn with one short line. If the work is not clear yet, just end your turn.`,
					display: false,
				},
			],
			continue: true,
		};
	});

	// Sub-agents share their parent's session and tab, so they must not rename them.
	pi.on("tool_call", async (event) => {
		if (!isSubAgent || event.toolName !== "bash") return;
		const command = String((event.input as { command?: unknown }).command ?? "");
		if (!REX_RENAME_COMMAND_PATTERN.test(command)) return;
		return {
			block: true,
			reason: "Sub-agents must not rename the Rex session, tabs or panes; the parent agent owns them.",
		};
	});
}
