// The transport against the real Claude Code and its login: what no fake can prove. It uses the subscription's quota,
// so it has its own name and script, a small model and little thinking. Each case goes as a session's requests do: the
// models the CLI lists, as JSON, through the provider the built worker facet contributes. Each fact asked for is
// random, so a right answer means the model really got it.
//
// The test's processes are told from every other Claude Code on this machine by their temporary folder, which is in
// their arguments. Others are never touched.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomInt } from "node:crypto";
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { crc32, deflateSync } from "node:zlib";
import type { AssistantMessage, Message, SimpleStreamOptions, Tool, TranscriptContext } from "@earendil-works/pi-ai";
import { type Api, BACKGROUND_CONTEXT as context, type Model } from "@earendil-works/pi-roam/v1";
import { ids, testPlugin } from "@earendil-works/pi-roam/v1/testing";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { discoverClaudeCatalog } from "../claude-discovery.ts";
import { claudeWorkerEnvironment } from "../claude-environment.ts";
import { claudeModelsOfRows } from "../claude-models.ts";
import { ANTHROPIC_MODELS } from "./claude-fixture.ts";

const MODEL = "claude-haiku-5-5";

/** How long one answer may take. */
const ANSWER_MS = 60_000;

/** How long an ended process may still be listed. */
const PROCESS_END_MS = 5_000;

const SYSTEM = "You are a terse assistant. Answer with exactly what is asked for and nothing else.";

type StreamedAnswer = { readonly message: AssistantMessage; readonly events: readonly string[] };

/** The model as the server delivers it to a worker: discovered, then JSON. */
async function discoveredModel(): Promise<Model<Api>> {
	const rows = await discoverClaudeCatalog(process.env);
	const model = claudeModelsOfRows(rows, ANTHROPIC_MODELS).find(({ id }) => id === MODEL);
	assert.ok(model, `Claude Code lists no ${MODEL}: ${rows.map(({ value }) => value).join(", ")}`);
	return JSON.parse(JSON.stringify(model)) as Model<Api>;
}

/** A session's worker, with what its cases ask it and see of it. */
async function liveWorker(t: TestContext) {
	const before = process.env.TMPDIR;
	const folder = await realpath(await mkdtemp(join(tmpdir(), "pi-claude-live-")));
	process.env.TMPDIR = folder;
	const root = fileURLToPath(new URL("../", import.meta.url));
	const worker = await testPlugin(root, { kind: "worker", session: ids.session("live") }, context);
	let closed: Promise<void> | undefined;
	const close = () => (closed ??= worker.close(context));
	t.after(async () => {
		await close();
		if (before === undefined) delete process.env.TMPDIR;
		else process.env.TMPDIR = before;
		await rm(folder, { recursive: true, force: true });
	});
	const model = await discoveredModel();
	const [code] = worker.contributions(ModelProviderCode).flatMap(({ value }) => value);
	assert.ok(code, "the worker facet contributes the provider");
	const provider = await code.load();

	/** Answers `messages`, telling `onEvent` each event's type. */
	const ask = async (
		messages: readonly Message[],
		options: SimpleStreamOptions = {},
		onEvent?: (type: string) => void,
	): Promise<StreamedAnswer> => {
		const deadline = AbortSignal.timeout(ANSWER_MS);
		const signal = options.signal === undefined ? deadline : AbortSignal.any([options.signal, deadline]);
		// pi-ai brands the contexts it makes.
		const transcript = { messages: structuredClone(messages) } as unknown as TranscriptContext;
		const stream = provider.streamSimple(model, transcript, {
			reasoning: "low",
			sessionId: "live",
			cacheRetention: "short",
			env: claudeWorkerEnvironment(process.env),
			...options,
			signal,
		});
		const events: string[] = [];
		for await (const { type } of stream) {
			events.push(type);
			onEvent?.(type);
		}
		// Stored and read back, as a session's history is.
		const message = JSON.parse(JSON.stringify(await stream.result())) as AssistantMessage;
		t.diagnostic(`${message.stopReason} ${message.responseModel ?? message.model} ${JSON.stringify(message.usage)}`);
		return { message, events };
	};
	return { ask, close, folder };
}

/** This machine's processes with `folder` in their arguments: `<pid> <command>` each. */
async function processesOf(folder: string): Promise<string[]> {
	const { stdout } = await promisify(execFile)("ps", ["-axww", "-o", "pid=,command="], {
		timeout: 10_000,
		maxBuffer: 64 * 1024 * 1024,
	});
	return stdout
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.includes(folder));
}

/** The ids of `folder`'s Claude Code processes: those started with a system prompt file. */
async function claudePids(folder: string): Promise<string[]> {
	const processes = await processesOf(folder);
	return processes.filter((line) => line.includes("--system-prompt-file")).map((line) => line.split(" ")[0]!);
}

/** Fails unless `folder` soon has neither a process nor a file left. */
async function assertNothingLeft(folder: string): Promise<void> {
	const deadline = Date.now() + PROCESS_END_MS;
	let processes = await processesOf(folder);
	// `ps` can't be waited on: asked again until the deadline.
	while (processes.length > 0 && Date.now() < deadline) {
		await sleep(100);
		processes = await processesOf(folder);
	}
	assert.deepEqual(processes, []);
	const files = await readdir(folder);
	assert.deepEqual(
		files.filter((name) => name.startsWith("pi-claude-code-")),
		[],
	);
}

const systemMessage = (toolsAdded?: Tool[]): Message => ({
	role: "system",
	content: SYSTEM,
	...(toolsAdded ? { toolsAdded } : {}),
	timestamp: Date.now(),
});

const userMessage = (content: Extract<Message, { role: "user" }>["content"]): Message => ({
	role: "user",
	content,
	timestamp: Date.now(),
});

function answerText({ content }: AssistantMessage): string {
	return content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

/** Fails, in the answer's own words, unless it ended for `reason`. */
function assertStopped({ stopReason, errorMessage }: AssistantMessage, reason: AssistantMessage["stopReason"]): void {
	assert.equal(stopReason, reason, errorMessage);
}

/** Each digit as five rows of three pixels. */
const DIGITS = [
	"111101101101111",
	"010110010010111",
	"111001111100111",
	"111001111001111",
	"101101111001001",
	"111100111001111",
	"111100111101111",
	"111001001001001",
	"111101111101111",
	"111101111001111",
];

/** A PNG picture of `digits`, black on white. */
function digitsPicture(digits: string): Buffer {
	const scale = 24;
	const width = (digits.length * 4 + 1) * scale;
	const height = 7 * scale;
	const rows: Buffer[] = [];
	for (let y = 0; y < height; y += 1) {
		// Each row starts with its filter: none.
		const row = Buffer.alloc(width + 1, 255);
		row[0] = 0;
		const glyphRow = Math.floor(y / scale) - 1;
		for (let x = 0; x < width; x += 1) {
			const column = Math.floor(x / scale) - 1;
			const inGlyph = column >= 0 && column % 4 < 3 && glyphRow >= 0 && glyphRow < 5;
			const glyph = inGlyph ? DIGITS[Number(digits[Math.floor(column / 4)])] : undefined;
			if (glyph?.[glyphRow * 3 + (column % 4)] === "1") row[x + 1] = 0;
		}
		rows.push(row);
	}
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
		const length = Buffer.alloc(4);
		length.writeUInt32BE(data.length);
		const checksum = Buffer.alloc(4);
		checksum.writeUInt32BE(crc32(body));
		return Buffer.concat([length, body, checksum]);
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	// Eight bits a pixel, greyscale.
	header[8] = 8;
	const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const data = deflateSync(Buffer.concat(rows));
	return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", data), chunk("IEND", Buffer.alloc(0))]);
}

const BADGE_TOOL = {
	name: "badge.lookup",
	description: "Looks up a person's badge number by first name.",
	parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
	// pi-ai types parameters as a schema of its own maker; this is the same JSON Schema.
} as unknown as Tool;

describe("the transport with the real Claude Code", () => {
	it("answers, continues in the same warm process, and leaves nothing once closed", async (t) => {
		const { ask, close, folder } = await liveWorker(t);
		const code = String(randomInt(100_000, 1_000_000));
		const history = [systemMessage(), userMessage(`The locker code is ${code}. Reply with the word "noted".`)];
		const first = await ask(history);
		assertStopped(first.message, "stop");
		assert.match(answerText(first.message), /noted/iu);
		assert.equal(first.message.responseId?.startsWith("msg_"), true, "Anthropic's own id, from the relay");
		const warm = await claudePids(folder);
		assert.equal(warm.length, 1, "one process waits for the next message");

		const second = await ask([...history, first.message, userMessage("Which locker code did I give you?")]);
		assertStopped(second.message, "stop");
		assert.match(answerText(second.message), new RegExp(code, "u"));
		assert.deepEqual(await claudePids(folder), warm, "the same process answered");
		for (const { message } of [first, second]) {
			const relay = message.diagnostics?.find(({ type }) => type === "claude-code.turn-relay")?.details;
			assert.equal(relay?.upstreamRequests, 1);
		}

		await close();
		await assertNothingLeft(folder);
	});

	it("calls a tool of Pi's and answers with its result", async (t) => {
		const { ask, folder } = await liveWorker(t);
		const badge = String(randomInt(100_000, 1_000_000));
		const history = [systemMessage([BADGE_TOOL]), userMessage("Look up Marta's badge number and tell it to me.")];
		const call = await ask(history);
		assertStopped(call.message, "toolUse");
		const calls = call.message.content.filter((block) => block.type === "toolCall");
		assert.deepEqual(
			calls.map(({ name, arguments: input }) => [name, input]),
			[["badge.lookup", { name: "Marta" }]],
		);
		await assertNothingLeft(folder);

		const result: Message = {
			role: "toolResult",
			toolCallId: calls[0]!.id,
			toolName: "badge.lookup",
			content: [{ type: "text", text: `Marta: ${badge}` }],
			isError: false,
			timestamp: Date.now(),
		};
		const answer = await ask([...history, call.message, result]);
		assertStopped(answer.message, "stop");
		assert.match(answerText(answer.message), new RegExp(badge, "u"));
	});

	it("reads an image", async (t) => {
		const { ask } = await liveWorker(t);
		const digits = String(randomInt(1_000, 10_000));
		const picture = digitsPicture(digits).toString("base64");
		const { message } = await ask([
			systemMessage(),
			userMessage([
				{ type: "text", text: "Which four digits does this picture show? Reply with the digits only." },
				{ type: "image", data: picture, mimeType: "image/png" },
			]),
		]);
		assertStopped(message, "stop");
		assert.equal(answerText(message).replaceAll(/\s/gu, ""), digits);
	});

	it("stops in the middle of an answer and leaves no process", async (t) => {
		const { ask, folder } = await liveWorker(t);
		const stop = new AbortController();
		let running: Promise<string[]> | undefined;
		const { message, events } = await ask(
			[systemMessage(), userMessage("Write the numbers from 1 to 2000 in words, one per line.")],
			{ signal: stop.signal },
			(type) => {
				if (type !== "text_delta" || running !== undefined) return;
				running = claudePids(folder);
				// Aborted either way: a failed `ps` is told below.
				void running.then(
					() => stop.abort(),
					() => stop.abort(),
				);
			},
		);
		assert.ok(running, `the answer started: ${message.errorMessage}`);
		assert.equal((await running).length, 1, "its process was running");
		assertStopped(message, "aborted");
		assert.equal(events.includes("done"), false);
		assert.ok(answerText(message).length > 0, "what came is kept");
		await assertNothingLeft(folder);
	});
});
