// What the tests share: the fake CLI as this system starts it, a folder and a pool that end with their test, pi-ai's
// Anthropic models as the server passes them in, and frames written short.

import { once } from "node:events";
import { existsSync, watch } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import type { AnthropicModels } from "../claude-models.ts";
import type { ClaudeTurnInput, ClaudeTurnOutput } from "../claude-process.ts";
import { ClaudeProcessPool } from "../claude-process-pool.ts";
import type { NativeFrame } from "../native-protocol.ts";

const FAKE_SCRIPT = fileURLToPath(new URL("fake-claude.mjs", import.meta.url));
const INERT_MCP = fileURLToPath(new URL("../inert-mcp.mjs", import.meta.url));

/** pi-ai's Anthropic models by id. */
export const ANTHROPIC_MODELS: AnthropicModels = new Map(
	getBuiltinModels("anthropic").map((model) => [model.id, model]),
);

/** A folder of the test's own, removed after it. */
export async function testFolder(t: TestContext): Promise<string> {
	const folder = await realpath(await mkdtemp(join(tmpdir(), "pi claude test-")));
	t.after(() => rm(folder, { recursive: true, force: true }));
	return folder;
}

/** The variables each test set, as they were before it. */
const environmentsBefore = new WeakMap<TestContext, Map<string, string | undefined>>();

/** Sets variables of this process, which a server facet reads, until the test ends. */
export function setTestEnvironment(t: TestContext, values: Record<string, string>): void {
	let before = environmentsBefore.get(t);
	if (before === undefined) {
		const kept = new Map<string, string | undefined>();
		// Once for the whole test: its hooks run in the order they were made, so one per call would end with the
		// value a variable had between two changes.
		t.after(() => {
			for (const [name, value] of kept) {
				if (value === undefined) delete process.env[name];
				else process.env[name] = value;
			}
		});
		environmentsBefore.set(t, kept);
		before = kept;
	}
	for (const [name, value] of Object.entries(values)) {
		if (!before.has(name)) before.set(name, process.env[name]);
		process.env[name] = value;
	}
}

/** Waits until file `path` exists. */
export async function fileMade(path: string): Promise<void> {
	const watcher = watch(dirname(path));
	try {
		while (!existsSync(path)) await once(watcher, "change");
	} finally {
		watcher.close();
	}
}

/** A secret as a failing CLI may print it: long, so that a cut to length can fall into it. */
export const LEAKED_SECRET = `sk-ant-oat01-${"s3cr3t".repeat(20)}`;

/** The fake CLI's command. Windows can't start a script by its first line, so there it is a `.cmd` in `folder`. */
export async function fakeClaudeCommand(folder: string): Promise<string> {
	if (process.platform !== "win32") return FAKE_SCRIPT;
	const shim = join(folder, "fake claude.cmd");
	await writeFile(shim, `@ECHO off\r\n"${process.execPath}" "${FAKE_SCRIPT}" %*\r\n`);
	return shim;
}

/** Nobody listens there: a turn that asks without an upstream of the test's fails, and never reaches Anthropic. */
const NO_UPSTREAM = "http://127.0.0.1:9";

/** A pool that asks a test's upstream instead of Anthropic. */
class TestPool extends ClaudeProcessPool {
	readonly #upstreamUrl: string;

	constructor(upstreamUrl: string) {
		super(INERT_MCP);
		this.#upstreamUrl = upstreamUrl;
	}

	override run(input: ClaudeTurnInput): Promise<ClaudeTurnOutput> {
		return super.run({ upstreamUrl: this.#upstreamUrl, ...input });
	}
}

/** A pool asking `upstreamUrl`, whose processes end with the test. */
export function testPool(t: TestContext, upstreamUrl = NO_UPSTREAM): ClaudeProcessPool {
	const pool = new TestPool(upstreamUrl);
	t.after(() => pool.close());
	return pool;
}

/** A turn of the fake CLI at `command` asking `frames`. */
export function fakeTurn(
	command: string,
	frames: readonly NativeFrame[],
	{ env, ...rest }: Partial<ClaudeTurnInput> = {},
): ClaudeTurnInput {
	return {
		model: "sonnet",
		frames,
		systemPrompt: "system",
		manifest: [],
		extraBody: { tools: [] },
		timeoutMs: 20_000,
		...rest,
		env: { PI_CLAUDE_CODE_COMMAND: command, ...env },
	};
}

/** A user message to answer. */
export function userFrame(text: string): NativeFrame {
	return { type: "user", message: { role: "user", content: [{ type: "text", text }] } };
}

/** A user message that was answered. */
export function answeredFrame(text: string): NativeFrame {
	return { ...userFrame(text), shouldQuery: false };
}

/** The answer `content` as history. */
export function assistantFrame(content: unknown[], model?: string): NativeFrame {
	return { type: "assistant", message: { role: "assistant", content, ...(model ? { model } : {}) } };
}
