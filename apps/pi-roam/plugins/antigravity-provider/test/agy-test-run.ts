// What the transport's tests share: runs of the stand-in `agy` with what it logged, and transcripts as Pi Roam makes
// them. Each case's processes and folders go with the case.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { AssistantMessage, SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-roam/v1/worker";
import { agyModelDefinition } from "../agy-models.ts";
import { AgySessions, type AgyTimings } from "../agy-sessions.ts";
import { createAgyStream } from "../agy-stream.ts";

/** The stand-in for `agy`. */
export const FAKE_AGY = fileURLToPath(new URL("fake-agy.mjs", import.meta.url));

/** A one-pixel PNG. */
export const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

/** The tool the stand-in calls. */
export const READ_TOOL = {
	name: "read",
	description: "Read a file",
	parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
};

export type Messages = TranscriptContext["messages"];

const model = agyModelDefinition({ id: "gemini-helium", name: "Gemini Helium", levels: ["low", "high"] });

/** A new folder that goes with the case. */
export function caseFolder(t: TestContext): string {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-test-"));
	t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
	return folder;
}

/** Far longer than any wait here takes. Without an end, one that never comes would keep the process running for good. */
const WAIT_LIMIT_MS = 60_000;

/** The first answer of `probe` that isn't `undefined` or false: for what another process does. */
export async function eventually<T>(probe: () => T | undefined | false | Promise<T | undefined | false>): Promise<T> {
	const end = Date.now() + WAIT_LIMIT_MS;
	while (Date.now() < end) {
		const found = await probe();
		if (found !== undefined && found !== false) return found;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	throw new Error(`It never came: ${probe}`);
}

/** Transcript messages with times of their own, in order. */
let clock = 1;
// The builders below give each message the fields its role has.
const message = (fields: object) => ({ timestamp: clock++, ...fields }) as Messages[number];

export const userMessage = (content: string | object[]) => message({ role: "user", content });

export const systemMessage = (content: string, toolsAdded: object[] = []) =>
	message({ role: "system", content, toolsAdded });

/** The ids of an answer's tool calls. */
export function toolCallIds(answer: AssistantMessage): string[] {
	return answer.content.flatMap((block) => (block.type === "toolCall" ? [block.id] : []));
}

/** The result of an answer's tool call at `index`. */
export function toolResult(answer: AssistantMessage, text: string, index = 0): Messages[number] {
	const toolCallId = toolCallIds(answer)[index];
	assert.ok(toolCallId !== undefined, JSON.stringify(answer));
	const content = [{ type: "text", text }];
	return message({ role: "toolResult", toolCallId, toolName: "read", content, isError: false });
}

/** An answer's text. */
export function textOf(answer: AssistantMessage): string {
	return answer.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

/** What the stand-in logged of one kind. */
type FakeLog = {
	readonly start: string;
	readonly prompt: readonly { readonly text: string; readonly data?: string }[];
	readonly option: readonly [string, string];
	readonly answer: readonly [file: string, text: string, isError: boolean];
	readonly permission: object;
	readonly cancelled: true;
};

/** A worker's transport over the stand-in, doing `mode`. Startup errors are retried at once. */
export function fakeAgyRun(t: TestContext, mode = "", timings: Partial<AgyTimings> = {}) {
	const folder = caseFolder(t);
	const log = path.join(folder, "log");
	const releaseFile = path.join(folder, "release");
	const env = {
		PI_ANTIGRAVITY_COMMAND: FAKE_AGY,
		FAKE_AGY_LOG: log,
		FAKE_AGY_RELEASE: releaseFile,
		FAKE_AGY: mode,
	};
	const sessions = new AgySessions({ startupPauseMs: 0, ...timings });
	t.after(() => sessions.close());
	const stream = createAgyStream(sessions);
	return {
		env,
		sessions,
		/** Asks for an answer to `messages`; with a `sessionId`, in a conversation. */
		ask: (messages: Messages, options: SimpleStreamOptions = {}) =>
			// The brand says only that pi-ai normalized the messages, as these are.
			stream(model, { messages: [...messages] } as TranscriptContext, { env, ...options }).result(),
		/** Lets the late mode make its second call. */
		release: () => fs.writeFileSync(releaseFile, ""),
		/** What the stand-in logged under `kind`, in order. */
		logged: <K extends keyof FakeLog>(kind: K): FakeLog[K][] => {
			const written = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
			// What follows the last line break is a line the stand-in is still writing.
			const lines = written.split("\n").slice(0, -1);
			return lines
				.map((line) => JSON.parse(line) as FakeLog)
				.filter((entry) => kind in entry)
				.map((entry) => entry[kind]);
		},
	};
}
