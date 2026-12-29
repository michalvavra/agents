/**
 * The hidden pane layer: one minimized Rex floating layer per tab that holds agent-run panes.
 * pane_run puts commands there as `run-<name>` panes, and the rex-subs package (~/Workspace/rex-subs)
 * puts sub-agents there as `sub-<name>` panes. Both find the layer by those label prefixes,
 * so they share it without talking to each other.
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** Label prefixes of panes that live in the hidden layer. */
export const HIDDEN_LAYER_LABEL_PREFIXES = ["sub-", "run-"];
/** Where a new hidden layer sits, as [x, y, w, h] fractions of the Rex window. */
const HIDDEN_LAYER_BOUNDS = [0.5, 0.04, 0.48, 0.92];

/** Result of one rex CLI call. */
export interface RexCliResult {
	code: number;
	stdout: string;
	stderr: string;
}

/** Runs one rex CLI command without a shell. Never throws; check code. */
export function runRexCli(args: string[], timeoutMs = 15000): Promise<RexCliResult> {
	const dir = process.env.REX_BIN_DIR;
	const rexBinary = dir && existsSync(join(dir, "rex")) ? join(dir, "rex") : "rex";
	return new Promise((resolve) => {
		execFile(rexBinary, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
			const code = error
				? typeof (error as { code?: unknown }).code === "number"
					? (error as { code: number }).code
					: 1
				: 0;
			resolve({ code, stdout: String(stdout), stderr: String(stderr) });
		});
	});
}

async function runRexCliJson<T>(args: string[]): Promise<T> {
	const result = await runRexCli(args);
	if (result.code !== 0)
		throw new Error(`rex ${args.slice(0, 3).join(" ")} failed: ${result.stderr.trim() || result.stdout.trim()}`);
	return JSON.parse(result.stdout) as T;
}

/** The Rex session and tab a pane is in. */
export interface RexPanePlacement {
	sessionId: string;
	windowId: string;
}

/** Asks Rex which session and tab a block is in (Rex sets only REX_BLOCK inside pi). */
export async function resolveRexPanePlacement(blockId: string): Promise<RexPanePlacement> {
	const inspected = await runRexCliJson<{ session_id: string; block: { window_id: string } }>([
		"block",
		"inspect",
		blockId,
		"--json",
	]);
	return { sessionId: inspected.session_id, windowId: inspected.block.window_id };
}

/** Reads a Rex tab's label, e.g. the default "Window 1a2b3c4d". */
export async function readRexWindowLabel(placement: RexPanePlacement): Promise<string | undefined> {
	const view = await runRexCliJson<{ windows: { window_id: string; label: string }[] }>([
		"api",
		"call",
		"-s",
		placement.sessionId,
		"session.view",
	]);
	return view.windows.find((w) => w.window_id === placement.windowId)?.label;
}

/** Whether a tab still has Rex's default label ("Window" plus 8 hex digits). */
export function isDefaultRexWindowLabel(label: string | undefined): boolean {
	return !label || /^Window [0-9a-f]{8}$/.test(label);
}

/** A floating layer and its panes, from session.view. */
export interface HiddenLayerView {
	layerId: string;
	minimized: boolean;
	blocks: { blockId: string; label: string }[];
}

/** Finds the hidden layer in a tab: the floating layer holding sub-* or run-* panes. */
export async function findHiddenLayer(placement: RexPanePlacement): Promise<HiddenLayerView | undefined> {
	const view = await runRexCliJson<{
		windows: {
			window_id: string;
			layers: {
				layer_id: string;
				kind: string;
				state?: string | null;
				blocks: { block_id: string; label: string }[];
			}[];
		}[];
	}>(["api", "call", "-s", placement.sessionId, "session.view"]);
	const window = view.windows.find((w) => w.window_id === placement.windowId);
	const layer = window?.layers.find(
		(l) =>
			l.kind === "floating" &&
			l.blocks.some((b) => HIDDEN_LAYER_LABEL_PREFIXES.some((prefix) => b.label.startsWith(prefix))),
	);
	if (!layer) return undefined;
	return {
		layerId: layer.layer_id,
		minimized: layer.state === "minimized",
		blocks: layer.blocks.map((b) => ({ blockId: b.block_id, label: b.label })),
	};
}

/** Shared by the rex extension (pane_run) and rex-subs, so both queue on the same lock in one pi process. */
const HIDDEN_LAYER_LOCK_KEY = Symbol.for("rex.hidden-layer.lock");

/**
 * Runs one hidden-layer pane opening at a time in this pi process. Without it, parallel tool calls each find
 * no hidden layer yet and each create one.
 */
export async function withHiddenLayerLock<T>(open: () => Promise<T>): Promise<T> {
	const globals = globalThis as Record<symbol, Promise<unknown> | undefined>;
	const previous = globals[HIDDEN_LAYER_LOCK_KEY] ?? Promise.resolve();
	const run = previous.catch(() => undefined).then(open);
	globals[HIDDEN_LAYER_LOCK_KEY] = run.catch(() => undefined);
	return run;
}

/** A new shell pane in the hidden layer: Rex starts the user's normal login shell in cwd. */
export interface HiddenPaneSpec {
	label: string;
	cwd: string;
}

/**
 * Opens a shell pane in the tab's hidden layer without taking focus and waits for its prompt: splits into the
 * layer when it exists, otherwise creates the layer and minimizes it.
 */
export async function openHiddenPane(
	placement: RexPanePlacement,
	pane: HiddenPaneSpec,
): Promise<{ blockId: string; layerId: string }> {
	const opened = await withHiddenLayerLock(() => openHiddenShellPane(placement, pane));
	await waitForShellPrompt(placement.sessionId, opened.blockId);
	return opened;
}

async function openHiddenShellPane(
	placement: RexPanePlacement,
	pane: HiddenPaneSpec,
): Promise<{ blockId: string; layerId: string }> {
	const layer = await findHiddenLayer(placement);
	if (layer && layer.blocks.length > 0) {
		const anchor = layer.blocks[layer.blocks.length - 1].blockId;
		const direction = layer.blocks.length % 2 === 1 ? "right" : "below";
		const created = await runRexCliJson<{ block_ids: string[] }>([
			"split",
			"-s",
			placement.sessionId,
			"-b",
			anchor,
			"--split",
			direction,
			"--focus=false",
			"--label",
			pane.label,
			"--cwd",
			pane.cwd,
			"--json",
		]);
		return { blockId: created.block_ids[0], layerId: layer.layerId };
	}
	const request = {
		session_id: placement.sessionId,
		window_id: placement.windowId,
		focus: false,
		bounds: HIDDEN_LAYER_BOUNDS,
		layout: { block: { flavor: "com.superlogical.terminal.shell", label: pane.label, options: { cwd: pane.cwd } } },
	};
	const created = await runRexCliJson<{ layer_id: string; block_ids: string[] }>([
		"api",
		"call",
		"-s",
		placement.sessionId,
		"session.new_layer",
		JSON.stringify(request),
	]);
	await setHiddenLayerMinimized(placement.sessionId, created.layer_id, true);
	return { blockId: created.block_ids[0], layerId: created.layer_id };
}

/** True when a pane's shell is at its prompt; false when a command runs in it; undefined when Rex cannot tell. */
export async function isShellAtPrompt(sessionId: string, blockId: string): Promise<boolean | undefined> {
	const result = await runRexCli(["block", "call", "-s", sessionId, "-b", blockId, "process"]);
	if (result.code !== 0) return undefined;
	const process = JSON.parse(result.stdout) as {
		child?: { pid: number };
		foreground?: { pid: number };
		ancestors?: { pid: number }[];
	};
	if (!process.foreground || !process.child) return undefined;
	// The shell is the terminal's child itself, or (macOS) the child of /usr/bin/login.
	return process.foreground.pid === process.child.pid || process.ancestors?.[0]?.pid === process.child.pid;
}

/** Waits until a shell pane shows its prompt, so typed input is not lost. */
export async function waitForShellPrompt(sessionId: string, blockId: string, timeoutMs = 10000): Promise<boolean> {
	const started = Date.now();
	while (Date.now() - started < timeoutMs) {
		if (await isShellAtPrompt(sessionId, blockId).catch(() => undefined)) {
			const screen = await runRexCli(["capture", "-s", sessionId, "-b", blockId]);
			if (screen.stdout.trim()) return true;
		}
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
	return false;
}

/** Types text into a pane exactly as given, as a person would; end it with \r to press Return. */
export async function typeIntoPane(sessionId: string, blockId: string, text: string): Promise<void> {
	const result = await runRexCli(["send", "-s", sessionId, "-b", blockId, text]);
	if (result.code !== 0) throw new Error(`rex send to pane ${blockId} failed: ${result.stderr.trim()}`);
}

/** Minimizes or restores a floating layer. */
export async function setHiddenLayerMinimized(sessionId: string, layerId: string, minimized: boolean): Promise<void> {
	await runRexCliJson([
		"api",
		"call",
		"-s",
		sessionId,
		"session.set_layer_state",
		JSON.stringify({ layer_id: layerId, state: minimized ? "minimized" : "normal" }),
	]);
}

/** Closes a pane in the hidden layer, keeping the layer minimized if it was. */
export async function closeHiddenPane(placement: RexPanePlacement, blockId: string): Promise<void> {
	const before = await findHiddenLayer(placement).catch(() => undefined);
	await runRexCli(["block", "close", "-s", placement.sessionId, blockId]);
	if (!before?.minimized) return;
	const after = await findHiddenLayer(placement).catch(() => undefined);
	if (after && !after.minimized) await setHiddenLayerMinimized(placement.sessionId, after.layerId, true);
}

/** Everything a pane shows (screen and scrollback), lines right-trimmed, without trailing blank lines. */
export async function readPaneText(sessionId: string, blockId: string): Promise<string> {
	const captured = await runRexCli(["capture", "-s", sessionId, "-b", blockId]);
	return captured.stdout
		.replace(/\s+$/u, "")
		.split("\n")
		.map((line) => line.trimEnd())
		.join("\n");
}

/** Turns a pane name into kebab-case: "Unit Tests!" -> "unit-tests". */
export function toPaneKebabName(name: string): string {
	return (
		name
			.normalize("NFKD")
			.replace(/[\u0300-\u036f]/g, "")
			.replace(/([a-z0-9])([A-Z])/g, "$1-$2")
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 40)
			.replace(/-+$/g, "") || "job"
	);
}
