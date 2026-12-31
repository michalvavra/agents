// Claude Code's requests made Pi's again: its reminders gone, the prefix the same from turn to turn, at most four cache
// breakpoints, and an error for a request that isn't Pi's history. Pure; the shapes are ones the real CLI sent.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prepareReplayFrames, type SystemInjection } from "../conversation-replay.ts";
import type { NativeFrame, WireMessage as SentMessage } from "../native-protocol.ts";
import { rewriteTurnRequest } from "../request-rewrite.ts";

type Block = Record<string, unknown>;
type WireMessage = { role: string; content: unknown };

const text = (value: string): Block => ({ type: "text", text: value });
const memory = "<system-reminder>[MEMORY.md contents]</system-reminder>";
const account = "<system-reminder># userEmail\nuser@example.com</system-reminder>";

/** Canonical frames for the non-system messages of a wire request without reminders. */
function framesFor(messages: WireMessage[]): NativeFrame[] {
	return messages
		.filter((message) => message.role !== "system")
		.map((message) => ({
			type: message.role as "user" | "assistant",
			message: {
				role: message.role as "user" | "assistant",
				content: structuredClone(message.content) as unknown[],
			},
		}));
}

/** The rewrite of the request `body`. */
function rewriteBody<T extends object>(
	body: T,
	frames: NativeFrame[],
	initialSystemMessages?: SentMessage[],
	systemInjections?: readonly SystemInjection[],
): T {
	const history = { frames, initialSystemMessages, systemInjections };
	return JSON.parse(rewriteTurnRequest(Buffer.from(JSON.stringify(body)), history).body.toString("utf8"));
}

/** The messages of the rewrite of a request of `wire`. */
function rewrite(
	wire: WireMessage[],
	frames: NativeFrame[],
	initialSystemMessages?: SentMessage[],
	injections?: readonly SystemInjection[],
): WireMessage[] {
	return rewriteBody({ messages: wire }, frames, initialSystemMessages, injections).messages;
}

const withoutMarkers = (value: unknown): unknown =>
	JSON.parse(JSON.stringify(value, (key, child) => (key === "cache_control" ? undefined : child)));

function contentHas(message: { content: unknown }, text: string): boolean {
	return Array.isArray(message.content) && message.content.some((block) => (block as Block).text === text);
}

/** How many cache breakpoints `value` has. */
function countMarkers(value: unknown): number {
	if (Array.isArray(value)) return value.reduce((sum: number, child) => sum + countMarkers(child), 0);
	if (typeof value !== "object" || value === null) return 0;
	return Object.entries(value).reduce(
		(sum, [key, child]) => sum + (key === "cache_control" ? 1 : countMarkers(child)),
		0,
	);
}

describe("the request rewrite", () => {
	it("stabilizes Claude Code's native replay reminders and cache breakpoint", () => {
		const initialSystemMessages = [
			{
				role: "system",
				content: [
					{
						type: "text",
						text: "environment reminder\ndate reminder",
						cache_control: { type: "ephemeral", ttl: "1h" },
					},
				],
			},
		];
		const canonical = [
			{ role: "user", content: [text("inspect")] },
			{ role: "assistant", content: [text("first reply")] },
			{ role: "user", content: [text("follow up")] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "old result" }] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t2", name: "read", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: "current result" }] },
		];
		const current = [
			{ role: "user", content: [text("changed reminder"), text("inspect")] },
			{ role: "system", content: "environment reminder" },
			{ role: "assistant", content: [text("first reply")] },
			{ role: "user", content: [text(account), text("follow up")] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "old result" }] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t2", name: "read", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: `current result\n${account}` }] },
			{
				role: "system",
				content: [{ type: "text", text: "date reminder", cache_control: { type: "ephemeral", ttl: "1h" } }],
			},
		];

		const rewritten = rewrite(current, framesFor(canonical), initialSystemMessages);
		assert.equal(rewritten.length, 8);
		assert.equal((rewritten[1]?.content as Block[])[0]?.text as string, "environment reminder\ndate reminder");
		assert.equal((rewritten[1]?.content as Block[])[0]?.cache_control, undefined);
		assert.deepEqual(
			withoutMarkers(rewritten.filter((message) => message.role !== "system")),
			withoutMarkers(canonical),
		);
		assert.deepEqual((rewritten[5]?.content as Block[]).at(-1)?.cache_control, { type: "ephemeral", ttl: "1h" });
		assert.deepEqual((rewritten.at(-1)?.content as Block[]).at(-1)?.cache_control, { type: "ephemeral", ttl: "1h" });
	});

	it("keeps the prefix stable when the date reminder sits mid-history", () => {
		const environment = { role: "system", content: "environment reminder\nToday's date is 2026-11-08." };
		const date = { role: "system", content: "Today's date is 2026-11-08." };
		const inspect = { role: "user", content: [text("inspect")] };
		const call = { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] };
		const result = { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "result" }] };
		const reply = { role: "assistant", content: [text("done")] };
		const thanks = { role: "user", content: [text("thanks")] };
		const ok = { role: "assistant", content: [text("ok")] };
		const next = { role: "user", content: [text("next")] };

		// Claude Code appended the date after the tool result, and the process kept it there.
		const first = rewrite(
			[inspect, environment, call, result, date, reply, thanks],
			framesFor([inspect, call, result, reply, thanks]),
			[environment],
		);
		// A later fresh replay of the same history has no date at that position.
		const second = rewrite(
			[inspect, environment, call, result, reply, thanks, ok, next],
			framesFor([inspect, call, result, reply, thanks, ok, next]),
			[environment],
		);

		assert.deepEqual(withoutMarkers(second.slice(0, first.length)), withoutMarkers(first));
	});

	it("drops a repeated date reminder without captured system messages", () => {
		const canonical = [
			{ role: "user", content: [text("inspect")] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "result" }] },
			{ role: "assistant", content: [text("done")] },
		];
		const wire = [
			canonical[0]!,
			{ role: "system", content: "environment reminder\nToday's date is 2026-11-08." },
			canonical[1]!,
			canonical[2]!,
			{ role: "system", content: "Today's date is 2026-11-08." },
			canonical[3]!,
		];
		const rewritten = rewrite(wire, framesFor(canonical));
		assert.deepEqual(
			rewritten.map((message) => message.role),
			["user", "system", "assistant", "user", "assistant"],
		);
	});

	it("moves a new date reminder to the end so warm and fresh turns share a prefix", () => {
		const environment = { role: "system", content: "environment reminder\nToday's date is 2026-11-25." };
		const date = { role: "system", content: "Today's date is 2026-11-26." };
		const first = { role: "user", content: [text("first")] };
		const answer = { role: "assistant", content: [text("answer")] };
		const second = { role: "user", content: [text("second")] };
		const reply = { role: "assistant", content: [text("reply")] };
		const third = { role: "user", content: [text("third")] };
		const history = [first, answer, second, reply, third];

		// The first turn after midnight: Claude Code appends the new date.
		const before = rewrite([first, environment, answer, second, date], framesFor([first, answer, second]), [
			environment,
		]);
		// A warm process keeps the reminder where that turn ended; a fresh one appends it again.
		const warm = rewrite([first, environment, answer, second, date, reply, third], framesFor(history), [environment]);
		const fresh = rewrite([first, environment, answer, second, reply, third, date], framesFor(history), [
			environment,
		]);

		assert.deepEqual(warm, fresh);
		assert.deepEqual(withoutMarkers(warm.at(-1)), date);
		assert.deepEqual(withoutMarkers(warm.slice(0, before.length - 1)), withoutMarkers(before.slice(0, -1)));

		// The previous turn cached up to its last user message, which this turn marks too.
		const marked = (messages: WireMessage[]) =>
			messages.flatMap((message, index) =>
				Array.isArray(message.content) && message.content.some((block: Block) => block.cache_control)
					? [index]
					: [],
			);
		assert.deepEqual(marked(before), [3]);
		assert.deepEqual(marked(warm), [3, 5]);
	});

	it("keeps only the newest date reminder and the rest of its system message", () => {
		const environment = { role: "system", content: "environment reminder\nToday's date is 2026-11-25." };
		const canonical = [
			{ role: "user", content: [text("first")] },
			{ role: "assistant", content: [text("answer")] },
			{ role: "user", content: [text("second")] },
			{ role: "assistant", content: [text("reply")] },
			{ role: "user", content: [text("third")] },
		];
		const wire = [
			canonical[0]!,
			environment,
			canonical[1]!,
			canonical[2]!,
			{ role: "system", content: [text("Today's date is 2026-11-26."), text("parallel tool nudge")] },
			canonical[3]!,
			canonical[4]!,
			{ role: "system", content: "Today's date is 2026-11-27." },
		];

		assert.deepEqual(withoutMarkers(rewrite(wire, framesFor(canonical), [environment])), [
			canonical[0],
			environment,
			canonical[1],
			canonical[2],
			{ role: "system", content: [text("parallel tool nudge")] },
			canonical[3],
			canonical[4],
			{ role: "system", content: "Today's date is 2026-11-27." },
		]);
	});

	it("strips reminders when the first user message carries none (issue #27)", () => {
		const canonical = [
			{ role: "user", content: [text("inspect")] },
			{ role: "assistant", content: [text("first reply")] },
			{ role: "user", content: [text("follow up")] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "result" }] },
		];
		const wire = [
			{ role: "user", content: [text("inspect")] },
			{ role: "assistant", content: [text("first reply")] },
			{ role: "user", content: [text(memory), text(account), text("follow up")] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
			{
				role: "user",
				content: [{ type: "tool_result", tool_use_id: "t1", content: `result\n${memory}${account}` }],
			},
		];
		// No captured system messages: stripping must not depend on them.
		assert.deepEqual(rewrite(wire, framesFor(canonical)), canonical);
		assert.deepEqual(
			withoutMarkers(
				rewrite(wire, framesFor(canonical), [{ role: "system", content: "environment reminder" }]).filter(
					(message) => message.role !== "system",
				),
			),
			canonical,
		);
	});

	it("accepts a string first user message from a slash-like prompt", () => {
		const prompt = "/tmp/photo.jpg what is this?";
		const canonical = [
			{ role: "user", content: [text(prompt)] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "result" }] },
		];
		const wire = [{ role: "user", content: prompt }, ...canonical.slice(1)];
		assert.deepEqual(withoutMarkers(rewrite(wire, framesFor(canonical))), canonical);
	});

	it("strips reminder tails from tool results whatever their separator or subset", () => {
		const canonicalResult = { type: "tool_result", tool_use_id: "t1", content: "result" };
		const frames = framesFor([
			{ role: "user", content: [text("inspect")] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
			{ role: "user", content: [canonicalResult] },
		]);
		for (const tail of [
			`\n${memory}\n${account}`,
			`\n\n${memory}\n\n${account}`,
			`\n\n${account}`,
			`\n${account}`,
			account,
		]) {
			const rewritten = rewrite(
				[
					{ role: "user", content: [text("inspect")] },
					{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
					{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: `result${tail}` }] },
				],
				frames,
			);
			assert.deepEqual((rewritten[2]?.content as Block[])[0]?.content, "result", JSON.stringify(tail));
		}
	});

	it("strips reminder blocks from text-array tool results and keeps Claude Code's images", () => {
		const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "original" } };
		const resized = { type: "image", source: { type: "base64", media_type: "image/png", data: "resized" } };
		const note = text(
			"[Image: original 4000x4000, displayed at 2000x2000. Multiply coordinates by 2.00 to map to original image.]",
		);
		const frames = framesFor([
			{ role: "user", content: [text("look"), image] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [text("result"), image] }] },
		]);
		const rewritten = rewrite(
			[
				{ role: "user", content: [text(memory), text("look"), resized, note] },
				{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
				{
					role: "user",
					content: [
						{ type: "tool_result", tool_use_id: "t1", content: [text("result"), image, text(`\n${account}`)] },
						text(memory),
					],
				},
			],
			frames,
		);
		assert.deepEqual(rewritten[0]?.content, [text("look"), resized, note]);
		assert.deepEqual(rewritten[2]?.content, [
			{ type: "tool_result", tool_use_id: "t1", content: [text("result"), image] },
		]);
	});

	it("keeps Pi's own image scale note exactly once in a tool result", () => {
		const image = { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "resized" } };
		const note = text(
			"[Image: original 2400x1784, displayed at 2000x1487. Multiply coordinates by 1.20 to map to original image.]",
		);
		const result = [
			text("Script completed\nOutput:\n"),
			text("[Image saved to /tmp/shot.jpg (image/jpeg, 57.1KB)]"),
			image,
			note,
			text("<console_output>done</console_output>"),
		];
		const canonical = [
			{ role: "user", content: [text("inspect")] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: result }] },
		];
		const withReminder = structuredClone(canonical);
		((withReminder[2]!.content as Block[])[0]!.content as Block[]).push(text(`\n${account}`));
		for (const wire of [structuredClone(canonical), withReminder]) {
			const rewritten = rewrite(wire, framesFor(canonical));
			assert.deepEqual(withoutMarkers(rewritten), canonical);
			const content = (rewritten[2]?.content as Block[])[0]?.content as Block[];
			assert.equal(content.filter((block) => block.text === note.text).length, 1);
		}
	});

	it("keeps replaying a long session after Claude Code removes its oldest images", () => {
		// Claude Code caps the images in one request. Past the cap it removes the
		// oldest ones itself, so the request no longer holds every image Pi sent.
		const removed =
			"[media removed: request limit. You have already seen this, and what you concluded from it still stands. " +
			"It made room for newer images and documents. Re-reading pushes out others and re-sends everything, so don't re-read them all.]";
		const image = (data: string): Block => ({
			type: "image",
			source: { type: "base64", media_type: "image/png", data },
		});
		const toolUse = (id: string): WireMessage => ({
			role: "assistant",
			content: [{ type: "tool_use", id, name: "read", input: {} }],
		});
		const frames = framesFor([
			{ role: "user", content: [image("pasted-old"), text("compare these"), image("pasted-new")] },
			toolUse("t1"),
			{
				role: "user",
				content: [{ type: "tool_result", tool_use_id: "t1", content: [text("old screenshot"), image("old")] }],
			},
			toolUse("t2"),
			{
				role: "user",
				content: [{ type: "tool_result", tool_use_id: "t2", content: [text("new screenshot"), image("new")] }],
			},
		]);

		const rewritten = rewrite(
			[
				// A removed image in the user's own message leaves nothing behind.
				{ role: "user", content: [text(memory), text("compare these"), image("pasted-new")] },
				toolUse("t1"),
				// Inside a tool result, a note takes the removed image's place.
				{
					role: "user",
					content: [{ type: "tool_result", tool_use_id: "t1", content: [text("old screenshot"), text(removed)] }],
				},
				toolUse("t2"),
				{
					role: "user",
					content: [{ type: "tool_result", tool_use_id: "t2", content: [text("new screenshot"), image("new")] }],
				},
			],
			frames,
		);

		// The removal is Claude Code's call: sending the image back would only hit
		// the same limit, so the request goes out as Claude Code trimmed it.
		assert.deepEqual(rewritten[0]?.content, [text("compare these"), image("pasted-new")]);
		assert.deepEqual(rewritten[2]?.content, [
			{ type: "tool_result", tool_use_id: "t1", content: [text("old screenshot"), text(removed)] },
		]);
		// Images that still fit are untouched.
		assert.deepEqual(rewritten[4]?.content, [
			{ type: "tool_result", tool_use_id: "t2", content: [text("new screenshot"), image("new")] },
		]);
	});

	it("keeps user-authored reminder-like text and ordinary output unchanged", () => {
		const canonical = [
			{ role: "user", content: [text("<system-reminder>mine</system-reminder>"), text("inspect")] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
			{
				role: "user",
				content: [
					{ type: "tool_result", tool_use_id: "t1", content: `file says\n${account}`, is_error: false },
					text("<system-reminder>also mine</system-reminder>"),
				],
			},
		];
		const wire = structuredClone(canonical);
		(wire[2]!.content as Block[])[0]!.content = `file says\n${account}\n${memory}`;
		assert.deepEqual(rewrite(wire, framesFor(canonical)), canonical);
		assert.deepEqual(rewrite(structuredClone(canonical), framesFor(canonical)), canonical);
	});

	it("moves a breakpoint on a dropped reminder to the canonical tail", () => {
		const marker = { type: "ephemeral" };
		const rewritten = rewrite(
			[{ role: "user", content: [text("inspect"), { ...text(memory), cache_control: marker }] }],
			framesFor([{ role: "user", content: [text("inspect")] }]),
		);
		assert.deepEqual(rewritten[0]?.content, [{ ...text("inspect"), cache_control: marker }]);
	});

	it("refuses requests that do not line up with Pi's history", () => {
		const frames = framesFor([
			{ role: "user", content: [text("inspect")] },
			{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "result" }] },
		]);
		assert.throws(
			() => rewrite([{ role: "user", content: [text("inspect")] }], frames),
			/1 user messages where Pi's history has 2/,
		);
		assert.throws(
			() =>
				rewrite(
					[
						{ role: "user", content: [text("inspect")] },
						{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
						{ role: "user", content: [{ type: "tool_result", tool_use_id: "other", content: "result" }] },
					],
					frames,
				),
			/lost a tool_result block in user message 1/,
		);
	});

	it("accepts a request from which Claude Code dropped blank user text", () => {
		// An extension notification, then the empty user message that woke the agent.
		const frames = prepareReplayFrames([
			{ role: "user", content: [{ type: "text", text: "process exited" }], timestamp: 1 },
			{ role: "user", content: [{ type: "text", text: "" }], timestamp: 1 },
		]);
		const wire = [{ role: "user", content: [text("process exited")] }];
		assert.deepEqual(rewrite(wire, frames), wire);
	});

	it("injects native system history at assistant boundaries", () => {
		const body = {
			system: [
				{ type: "text", text: "identity", cache_control: { type: "ephemeral", ttl: "1h" } },
				{ type: "text", text: "prompt", cache_control: { type: "ephemeral", ttl: "1h" } },
			],
			messages: [
				{ role: "user", content: [{ type: "text", text: "first" }] },
				{ role: "system", content: [{ type: "text", text: "environment" }] },
				{ role: "assistant", content: [{ type: "text", text: "answer" }] },
				{ role: "user", content: [{ type: "text", text: "second" }] },
				{ role: "system", content: [{ type: "text", text: "token reminder" }] },
			],
		};
		const rewritten = rewriteBody(body, framesFor(body.messages), undefined, [
			{
				beforeAssistant: 0,
				content: [{ type: "tool_addition", tool: { type: "tool_reference", name: "mcp__pi__beta" } }],
			},
			{
				beforeAssistant: null,
				content: [{ type: "tool_removal", tool: { type: "tool_reference", name: "mcp__pi__alpha" } }],
			},
		]) as typeof body;

		assert.deepEqual(
			rewritten.messages.map((message) => message.role),
			["user", "system", "system", "assistant", "user", "system"],
			"Claude Code's own reminder at the end is gone",
		);
		assert.equal(
			((rewritten.messages[2]?.content as Array<Record<string, unknown>>)[0] as Record<string, unknown>).type,
			"tool_addition",
		);
		assert.equal(
			((rewritten.messages.at(-1)?.content as Array<Record<string, unknown>>)[0] as Record<string, unknown>).type,
			"tool_removal",
		);
		assert.equal((rewritten.system[0] as Record<string, unknown>).cache_control, undefined);
		assert.deepEqual((rewritten.system[1] as Record<string, unknown>).cache_control, {
			type: "ephemeral",
			ttl: "1h",
		});
		assert.deepEqual((rewritten.messages[4]?.content as Array<Record<string, unknown>>).at(-1)?.cache_control, {
			type: "ephemeral",
			ttl: "1h",
		});
		assert.equal(
			(rewritten.messages.at(-1)?.content as Array<Record<string, unknown>>).at(-1)?.cache_control,
			undefined,
		);
	});

	it("keeps one breakpoint in a pre-marked multi-block final message (issue #10)", () => {
		// Shape Claude Code sends for Fable after a tool result: a trailing system
		// message whose first block is already marked.
		const marker = { type: "ephemeral", ttl: "1h" };
		const body = {
			system: [
				{ type: "text", text: "billing" },
				{ type: "text", text: "identity", cache_control: marker },
				{ type: "text", text: "prompt", cache_control: marker },
			],
			tools: [{ name: "mcp__pi__bash", input_schema: { type: "object" }, cache_control: marker }],
			messages: [
				{ role: "user", content: [{ type: "text", text: "run it" }] },
				{ role: "system", content: "environment" },
				{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "mcp__pi__bash", input: {} }] },
				{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "hi" }] },
				{
					role: "system",
					content: [
						{ type: "text", text: "date reminder", cache_control: marker },
						{ type: "text", text: "parallel tool nudge" },
					],
				},
			],
		};
		const rewritten = rewriteBody(
			body,
			framesFor(body.messages),
			[{ role: "system", content: [{ type: "text", text: "environment", cache_control: marker }] }],
			[],
		);
		assert.ok(countMarkers(rewritten) <= 4, `found ${countMarkers(rewritten)} cache_control markers`);
		assert.equal(rewritten.messages.length, 4, "Claude Code's own reminder at the end is gone");
		assert.deepEqual(
			(rewritten.messages[3]!.content as Array<Record<string, unknown>>).at(-1)?.cache_control,
			marker,
		);
	});

	it("keeps four breakpoints when a system update follows Claude Code's marked user message", () => {
		// Seen live 2026-11-07: Pi's mid-session "Updated system prompt section" arrives as a
		// trailing system message after the newest user message, which Claude Code had
		// already marked. That marker plus the final and previous-query markers made five
		// ("A maximum of 4 blocks with cache_control may be provided. Found 5.").
		const marker = { type: "ephemeral", ttl: "1h" };
		const body = {
			system: [
				{ type: "text", text: "billing" },
				{ type: "text", text: "identity", cache_control: marker },
				{ type: "text", text: "prompt", cache_control: marker },
			],
			tools: [{ name: "mcp__pi__bash", input_schema: { type: "object" }, cache_control: marker }],
			messages: [
				{ role: "user", content: [{ type: "text", text: "one" }] },
				{ role: "system", content: [{ type: "text", text: "environment" }] },
				{ role: "assistant", content: [{ type: "text", text: "a1" }] },
				{ role: "user", content: [{ type: "text", text: "two" }] },
				{ role: "assistant", content: [{ type: "text", text: "a2" }] },
				{ role: "user", content: [{ type: "text", text: "three", cache_control: marker }] },
				{ role: "system", content: [{ type: "text", text: "Updated system prompt section" }] },
			],
		};
		const rewritten = rewriteBody(
			body,
			framesFor(body.messages),
			[{ role: "system", content: [{ type: "text", text: "environment", cache_control: marker }] }],
			[{ beforeAssistant: null, content: [{ type: "text", text: "Updated system prompt section" }] }],
		);
		assert.equal(countMarkers(rewritten), 4);
		// The previous query ("two") and the final message keep the conversation markers.
		const messages = rewritten.messages as Array<{ role: string; content: unknown }>;
		const marked = messages.flatMap((message, index) => (countMarkers(message.content) ? [index] : []));
		// #35: the final breakpoint sits on the newest non-system message ("three").
		assert.deepEqual(marked, [
			messages.findIndex((message) => contentHas(message, "two")),
			messages.findIndex((message) => contentHas(message, "three")),
		]);
	});

	it("keeps four breakpoints when Pi history follows Claude Code's marked system tail", () => {
		const marker = { type: "ephemeral", ttl: "1h" };
		const canonical = [
			{ role: "user", content: [text("q0")] },
			{
				role: "assistant",
				content: [{ type: "tool_use", id: "t1", name: "mcp__pi__bash", input: { cache_control: "no-store" } }],
			},
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "r" }] },
		];
		const body = {
			system: [
				text("billing"),
				{ ...text("identity"), cache_control: marker },
				{ ...text("prompt"), cache_control: marker },
			],
			tools: [{ name: "mcp__pi__bash", input_schema: { type: "object" }, cache_control: marker }],
			messages: [
				canonical[0],
				{ role: "system", content: [{ ...text("environment"), cache_control: marker }] },
				canonical[1],
				canonical[2],
				{ role: "system", content: [{ ...text("date"), cache_control: marker }, text("nudge")] },
			],
		};
		const out = rewriteBody(body, framesFor(canonical), undefined, [
			{ beforeAssistant: null, content: [text("Updated system prompt section")] },
		]) as { messages: Array<{ role: string; content: Block[] }> };
		const markers = JSON.stringify(out).split('"cache_control":{').length - 1;
		assert.ok(markers <= 4, `found ${markers} cache_control markers`);
		assert.ok(out.messages[1]!.content[0]!.cache_control, "environment keeps its marker");
		// #35: the final breakpoint sits on the newest non-system message, not a trailing system message.
		assert.ok(
			out.messages.findLast((message) => message.role !== "system")!.content.at(-1)!.cache_control,
			"newest non-system message is marked",
		);
		const call = out.messages.find((message) => message.role === "assistant")!.content[0] as { input: Block };
		assert.deepEqual(call.input, { cache_control: "no-store" }, "a tool argument named cache_control is kept");
	});

	it("tells what later requests repeat: the environment, and apart from it what ended this one", () => {
		const user = { role: "user", content: [text("hi")] };
		const environment = { role: "system", content: "environment" };
		const date = { role: "system", content: "Today's date is 2026-12-29." };
		const answer = { role: "assistant", content: [text("ok")] };
		const told = (messages: WireMessage[]) =>
			rewriteTurnRequest(Buffer.from(JSON.stringify({ messages })), { frames: framesFor(messages) }).systemMessages;
		assert.deepEqual(told([user, environment, date]), { initial: [environment, date], preceding: [] });
		assert.deepEqual(told([user, environment, answer, user, date]), { initial: [environment], preceding: [date] });
		assert.deepEqual(told([user, answer, user]), { initial: [], preceding: [] });
	});
});
