/**
 * pane_run: runs tests, builds, dev servers and watchers in a hidden Rex pane (`run-<name>`) instead of the
 * agent's bash tool. The pane is a normal shell and the command is typed into it, so the user can open the
 * pane, see the command and its output, and keep using the shell. Panes stay open and are reused by name.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { bool, num, obj, oneOf, opt, str } from "@earendil-works/pi-schema";

import {
	closeHiddenPane,
	findHiddenLayer,
	isShellAtPrompt,
	openHiddenPane,
	readPaneText,
	resolveRexPanePlacement,
	toPaneKebabName,
	typeIntoPane,
	waitForShellPrompt,
} from "./rex-hidden-layer.ts";

const PANE_RUN_DEFAULT_TIMEOUT_SECONDS = 900;
const PANE_RUN_READY_TIMEOUT_MS = 30000;
const PANE_RUN_QUIET_MS = 3000;
const PANE_RUN_OUTPUT_LINES = 80;

/** Typed after the command so the shell prints its exit code: `[exit 0]`. The typed text itself has no digits. */
const PANE_RUN_EXIT_SUFFIX = `; printf '\\n[exit %s]\\n' "$?"`;
const PANE_RUN_EXIT_LINE_PATTERN = /^\[exit (\d+)\]$/gm;

/** Exit codes printed in a pane so far, oldest first. */
function listPrintedExitCodes(paneText: string): number[] {
	return [...paneText.matchAll(PANE_RUN_EXIT_LINE_PATTERN)].map((match) => Number(match[1]));
}

/** The output of the latest pane_run command: from its typed command line to the end, at most 80 lines. */
function sliceLatestRunOutput(paneText: string): string {
	const lines = paneText.split("\n");
	let start = 0;
	for (let i = lines.length - 1; i >= 0; i--) {
		if (lines[i].includes("[exit %s]")) {
			start = i;
			break;
		}
	}
	return lines.slice(start).slice(-PANE_RUN_OUTPUT_LINES).join("\n");
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Registers pane_run, which runs a command in the tab's hidden Rex layer. */
export function registerPaneRunTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "pane_run",
		label: "Run in Rex pane",
		description:
			"Run a command in a hidden (minimized) Rex pane named run-<name>: a normal shell with the command typed in, which the user can open. mode 'wait' (default) runs a finite job such as tests or a build and returns its exit code and output. mode 'background' starts a dev server or watcher, waits until it looks ready, and leaves it running. A pane with the same name is reused.",
		promptSnippet: "Run tests, builds, dev servers and watchers in hidden Rex panes",
		promptGuidelines: [
			"Use pane_run instead of bash for tests, builds, dev servers, watchers and anything that runs longer than about 30 seconds.",
			"Use pane_run with mode 'background' for dev servers and watchers; never background commands in bash with & or nohup.",
		],
		parameters: obj({
			name: str({
				description:
					"2-3 words naming the job, e.g. 'unit tests' or 'dev server'; the pane is run-<name in kebab-case>",
			}),
			command: str({ description: "Shell command, typed into the pane's shell as is" }),
			mode: opt({
				type: "string",
				...oneOf(["wait", "background"] as const, {
					description: "wait: finite job (default); background: dev server or watcher",
				}),
			}),
			cwd: opt(
				str({
					description:
						"Working directory for a new pane; defaults to this session's. A reused pane keeps its own directory.",
				}),
			),
			timeoutSeconds: opt(
				num({
					description: "wait mode: stop waiting after this many seconds (default 900); the job keeps running",
				}),
			),
			readyPattern: opt(
				str({ description: "background mode: regex in the output that means ready, e.g. 'Local:|listening on'" }),
			),
			restart: opt(
				bool({
					description:
						"If the pane is still running something, interrupt it (Ctrl-C) and run this command instead",
				}),
			),
		}),
		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			const parentBlockId = process.env.REX_BLOCK;
			if (!parentBlockId)
				throw new Error("pane_run: this pi is not running inside Rex (REX_BLOCK is not set); use bash instead.");
			const placement = await resolveRexPanePlacement(parentBlockId);
			const { sessionId } = placement;
			const label = `run-${toPaneKebabName(params.name)}`;
			const mode = params.mode ?? "wait";

			// Reuse the pane with this name: its shell keeps the history of earlier runs.
			let blockId = (await findHiddenLayer(placement))?.blocks.find((b) => b.label === label)?.blockId;
			if (blockId && (await isShellAtPrompt(sessionId, blockId)) === false) {
				if (!params.restart) {
					const output = sliceLatestRunOutput(await readPaneText(sessionId, blockId));
					return {
						content: [
							{
								type: "text",
								text: `${label} is still running (Rex block ${blockId}). Pass restart: true to interrupt it and run the new command.\n\n${output}`,
							},
						],
						details: undefined,
					};
				}
				await typeIntoPane(sessionId, blockId, "\u0003");
				if (!(await waitForShellPrompt(sessionId, blockId, 5000))) {
					await closeHiddenPane(placement, blockId);
					blockId = undefined;
				}
			}
			if (!blockId) blockId = (await openHiddenPane(placement, { label, cwd: params.cwd ?? ctx.cwd })).blockId;

			const exitCodesBefore = listPrintedExitCodes(await readPaneText(sessionId, blockId)).length;
			await typeIntoPane(sessionId, blockId, `${params.command}${PANE_RUN_EXIT_SUFFIX}\r`);
			onUpdate?.({
				content: [{ type: "text", text: `Running in ${label} (Rex block ${blockId})…` }],
				details: undefined,
			});

			const readNewExitCode = (paneText: string) => {
				const codes = listPrintedExitCodes(paneText);
				return codes.length > exitCodesBefore ? codes[codes.length - 1] : undefined;
			};

			if (mode === "background") {
				const readyPattern = params.readyPattern ? new RegExp(params.readyPattern, "i") : undefined;
				const started = Date.now();
				let lastText = "";
				let lastChange = Date.now();
				let readiness = "still starting";
				while (Date.now() - started < PANE_RUN_READY_TIMEOUT_MS && !signal?.aborted) {
					await sleep(1000);
					const text = sliceLatestRunOutput(await readPaneText(sessionId, blockId));
					if (readNewExitCode(text) !== undefined) {
						readiness = "exited";
						break;
					}
					if (readyPattern?.test(text)) {
						readiness = "ready";
						break;
					}
					if (text !== lastText) {
						lastText = text;
						lastChange = Date.now();
					} else if (!readyPattern && Date.now() - lastChange >= PANE_RUN_QUIET_MS) {
						readiness = "output went quiet";
						break;
					}
				}
				const output = sliceLatestRunOutput(await readPaneText(sessionId, blockId));
				const headline =
					readiness === "exited"
						? `${label} exited right away with code ${readNewExitCode(output)}.`
						: `${label} is running in the background (${readiness}), Rex block ${blockId}. Read more with: rex capture -b ${blockId}. Stop it with pane_run restart, or: rex block close ${blockId}.`;
				return { content: [{ type: "text", text: `${headline}\n\n${output}` }], details: undefined };
			}

			const timeoutMs = (params.timeoutSeconds ?? PANE_RUN_DEFAULT_TIMEOUT_SECONDS) * 1000;
			const started = Date.now();
			let exitCode: number | undefined;
			while (exitCode === undefined && Date.now() - started < timeoutMs && !signal?.aborted) {
				await sleep(1000);
				exitCode = readNewExitCode(await readPaneText(sessionId, blockId));
			}
			const output = sliceLatestRunOutput(await readPaneText(sessionId, blockId));
			if (exitCode === undefined) {
				const why = signal?.aborted
					? "Stopped waiting"
					: `Still running after ${params.timeoutSeconds ?? PANE_RUN_DEFAULT_TIMEOUT_SECONDS}s`;
				return {
					content: [{ type: "text", text: `${why}; ${label} keeps running (Rex block ${blockId}).\n\n${output}` }],
					details: undefined,
				};
			}
			return {
				content: [
					{
						type: "text",
						text: `${label} exited with code ${exitCode} (pane kept: Rex block ${blockId}).\n\n${output}`,
					},
				],
				details: undefined,
			};
		},
	});
}

/** Matches bash commands that background a job: `cmd &`, `cmd & other`, or nohup. `&&`, `2>&1` and `&>` do not match. */
const BASH_BACKGROUND_JOB_PATTERN = /\bnohup\b|(^|[^&>|<])&(?![&>])\s*($|;|\n|\s+\S)/;

/** Blocks bash commands that background a job inside Rex, pointing the agent to pane_run. */
export function registerBashBackgroundGuard(pi: ExtensionAPI): void {
	pi.on("tool_call", async (event) => {
		if (!process.env.REX_BLOCK || event.toolName !== "bash") return;
		const command = String((event.input as { command?: unknown }).command ?? "");
		if (!BASH_BACKGROUND_JOB_PATTERN.test(command)) return;
		return {
			block: true,
			reason: "In Rex, run background jobs with pane_run (mode 'background'), not with & or nohup in bash.",
		};
	});
}
