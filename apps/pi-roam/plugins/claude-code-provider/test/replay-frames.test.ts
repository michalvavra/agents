// Pi's history as Claude Code replays it: messages Anthropic accepts, signed answers sent back exactly while unchanged,
// and later tool changes in their native form. Pure.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Api, AssistantMessage, Message, Model, Tool } from "@earendil-works/pi-ai";
import { CLAUDE_TOOL_PREFIX, prepareClaudeTools } from "../claude-tools.ts";
import {
	initialSystemMessagesOf,
	precedingSystemMessagesOf,
	replayCarrierDiagnostic,
	replayedAnswerBlocks,
} from "../replay-carrier.ts";
import { prepareNativeToolChanges, prepareReplayFrames, prepareReplayMessages } from "../replay-frames.ts";

const usage = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

describe("replayed history", () => {
	it("prepares replay frames and groups tool results", () => {
		const assistant: AssistantMessage = {
			role: "assistant",
			api: "test",
			provider: "claude-code",
			model: "sonnet",
			content: [
				{ type: "thinking", thinking: "private", thinkingSignature: "signed" },
				{ type: "text", text: "checking" },
				{ type: "toolCall", id: "t1", name: "read", arguments: { path: "a" } },
				{ type: "toolCall", id: "t2", name: "read", arguments: { path: "b" } },
			],
			usage,
			stopReason: "toolUse",
			timestamp: 1,
		};
		const messages: Message[] = [
			{ role: "system", content: "system", timestamp: 0 },
			{ role: "user", content: "inspect", timestamp: 1 },
			assistant,
			{
				role: "toolResult",
				toolCallId: "t1",
				toolName: "read",
				content: [{ type: "text", text: "A" }],
				isError: false,
				timestamp: 2,
			},
			{
				role: "toolResult",
				toolCallId: "t2",
				toolName: "read",
				content: [{ type: "text", text: "B" }],
				isError: false,
				timestamp: 2,
			},
		];

		const frames = prepareReplayFrames(messages);
		assert.equal(frames.length, 3);
		assert.equal(frames[0]?.shouldQuery, false);
		assert.equal(frames[1]?.type, "assistant");
		// Claude Code strips signed thinking from turns whose model it can't confirm.
		assert.equal(frames[1]?.message.model, "sonnet");
		// The model that answered wins over the alias the turn was requested with.
		const answered = prepareReplayFrames(
			messages.with(2, { ...assistant, model: "default", responseModel: "claude-opus-5-5" }),
		);
		assert.equal(answered[1]?.message.model, "claude-opus-5-5");
		assert.equal((frames[1]?.message.content[2] as { name: string }).name, `${CLAUDE_TOOL_PREFIX}read`);
		assert.equal(frames[2]?.message.content.length, 2);
		assert.equal(frames[2]?.shouldQuery, undefined);
	});

	it("drops blank user text that Claude Code would remove from its request", () => {
		const reply: AssistantMessage = {
			role: "assistant",
			api: "test",
			provider: "other",
			model: "other",
			content: [{ type: "text", text: "reply" }],
			usage,
			stopReason: "stop",
			timestamp: 1,
		};
		const messages: Message[] = [
			// An image sent without a prompt.
			{
				role: "user",
				content: [
					{ type: "text", text: "" },
					{ type: "image", mimeType: "image/png", data: "AA==" },
				],
				timestamp: 1,
			},
			reply,
			// An extension notification, then the bare user message that woke the agent.
			{ role: "user", content: [{ type: "text", text: "process exited" }], timestamp: 2 },
			{ role: "user", content: [{ type: "text", text: "" }], timestamp: 2 },
			{ role: "user", content: " \n", timestamp: 2 },
			reply,
			// Text with content keeps its own whitespace.
			{ role: "user", content: " continue\n", timestamp: 3 },
		];

		assert.deepEqual(
			prepareReplayFrames(messages).map((frame) => frame.message.content),
			[
				[{ type: "image", source: { type: "base64", media_type: "image/png", data: "AA==" } }],
				[{ type: "text", text: "reply" }],
				[{ type: "text", text: "process exited" }],
				[{ type: "text", text: "reply" }],
				[{ type: "text", text: " continue\n" }],
			],
		);
	});

	it("replays native signed blocks only while the visible projection is unchanged", () => {
		const assistant: AssistantMessage = {
			role: "assistant",
			api: "test",
			provider: "claude-code",
			model: "sonnet",
			content: [
				{ type: "thinking", thinking: "private", thinkingSignature: "signed" },
				{ type: "text", text: "visible" },
			],
			usage,
			stopReason: "stop",
			timestamp: 1,
		};
		const native = {
			id: "m1",
			role: "assistant" as const,
			content: [
				{ type: "thinking" as const, thinking: "private", signature: "signed", extra: "preserved" },
				{ type: "text" as const, text: "visible" },
			],
			stop_reason: "end_turn",
		};
		const nativeSystems = [{ role: "system", content: [{ type: "text", text: "environment" }] }];
		assistant.diagnostics = [replayCarrierDiagnostic(native, assistant, { initial: nativeSystems, preceding: [] })];

		assert.deepEqual(initialSystemMessagesOf([assistant]), nativeSystems);
		const original = prepareReplayFrames([
			{ role: "user", content: "go", timestamp: 0 },
			assistant,
			{ role: "user", content: "again", timestamp: 2 },
		]);
		assert.equal((original[1]?.message.content[0] as { extra?: string }).extra, "preserved");

		assistant.content[1] = { type: "text", text: "edited" };
		const edited = prepareReplayFrames([
			{ role: "user", content: "go", timestamp: 0 },
			assistant,
			{ role: "user", content: "again", timestamp: 2 },
		]);
		assert.deepEqual(edited[1]?.message.content, [{ type: "text", text: "edited" }]);
	});

	it("builds cache-stable native tool declarations and chronological system changes", () => {
		const alpha = {
			name: "alpha",
			description: "alpha",
			parameters: { type: "object", properties: {} },
		} as unknown as Tool;
		const beta = {
			name: "beta_".repeat(20),
			description: "beta",
			parameters: { type: "object", properties: {} },
		} as unknown as Tool;
		const assistant: AssistantMessage = {
			role: "assistant",
			api: "test",
			provider: "claude-code",
			model: "opus",
			content: [{ type: "toolCall", id: "tool_1", name: beta.name, arguments: {} }],
			usage,
			stopReason: "toolUse",
			timestamp: 3,
		};
		const messages: Message[] = [
			{ role: "system", content: "base", toolsAdded: [alpha], timestamp: 0 },
			{ role: "user", content: "first", timestamp: 1 },
			{ role: "system", content: "beta is available", toolsAdded: [beta], timestamp: 2 },
			assistant,
			{
				role: "toolResult",
				toolCallId: "tool_1",
				toolName: beta.name,
				content: [{ type: "text", text: "ok" }],
				isError: false,
				timestamp: 4,
			},
			{ role: "system", content: "beta is gone", toolsRemoved: [{ name: beta.name }], timestamp: 5 },
			{ role: "user", content: "second", timestamp: 6 },
		];

		const betaWireName = prepareClaudeTools([beta]).nativeTools[0]!.name;
		const plan = prepareNativeToolChanges(messages, true)!;
		assert.deepEqual(prepareReplayFrames(messages)[1]?.message.content, [
			{ type: "tool_use", id: "tool_1", name: betaWireName, input: {} },
		]);
		assert.deepEqual(
			plan.requestTools.map((tool) => [tool.name, tool.defer_loading ?? false]),
			[
				[`${CLAUDE_TOOL_PREFIX}alpha`, false],
				["__pi_deferred_placeholder__", true],
				[betaWireName, true],
			],
		);
		assert.deepEqual(plan.requestTools[0]?.cache_control, { type: "ephemeral", ttl: "1h" });
		assert.equal(plan.systemInjections[0]?.beforeAssistant, 0);
		assert.deepEqual(plan.systemInjections[0]?.content, [
			{ type: "text", text: "beta is available" },
			{ type: "tool_addition", tool: { type: "tool_reference", name: betaWireName } },
		]);
		assert.equal(plan.systemInjections[1]?.beforeAssistant, null);
		assert.deepEqual(plan.systemInjections[1]?.content, [
			{ type: "text", text: "beta is gone" },
			{ type: "tool_removal", tool: { type: "tool_reference", name: betaWireName } },
		]);

		assert.equal(prepareNativeToolChanges(messages, false), undefined);
		assert.equal(
			prepareNativeToolChanges(
				[
					{ role: "system", content: "base", timestamp: 0 },
					{ role: "system", content: "late", toolsAdded: [alpha], timestamp: 1 },
					{ role: "user", content: "go", timestamp: 2 },
				],
				true,
			),
			undefined,
		);
		assert.equal(
			prepareNativeToolChanges(
				[
					...messages,
					{ role: "system", content: "", toolsAdded: [{ ...alpha, description: "changed" }], timestamp: 7 },
				],
				true,
			),
			undefined,
		);
	});

	it("keeps native replay only for the same model without changing the source history", () => {
		const model = {
			id: "sonnet",
			api: "claude-code-stream-json",
			provider: "claude-code",
			input: ["text", "image"],
		} as unknown as Model<Api>;
		const assistant: AssistantMessage = {
			role: "assistant",
			api: model.api,
			provider: model.provider,
			model: model.id,
			content: [
				{ type: "thinking", thinking: "[Reasoning redacted]", thinkingSignature: "opaque", redacted: true },
				{ type: "text", text: "visible" },
			],
			usage,
			stopReason: "stop",
			timestamp: 1,
		};
		const native = {
			role: "assistant" as const,
			content: [
				{ type: "redacted_thinking" as const, data: "opaque" },
				{ type: "text" as const, text: "visible" },
			],
		};
		assistant.diagnostics = [replayCarrierDiagnostic(native, assistant, undefined)];
		const messages: Message[] = [
			{ role: "user", content: "go", timestamp: 0 },
			assistant,
			{ role: "user", content: "again", timestamp: 2 },
		];
		const original = structuredClone(messages);

		const sameModel = prepareReplayFrames(prepareReplayMessages(messages, model));
		assert.deepEqual(sameModel[1]?.message.content, native.content);
		const otherModel = prepareReplayFrames(prepareReplayMessages(messages, { ...model, id: "opus" }));
		assert.deepEqual(otherModel[1]?.message.content, [{ type: "text", text: "visible" }]);
		assert.deepEqual(messages, original);
	});

	it("keeps parallel foreign calls distinct and links reversed results after id normalization", () => {
		const model = { id: "sonnet", api: "claude-code", provider: "claude-code" } as Model<Api>;
		const prefix = "x".repeat(64);
		const ids = ["a:b", "a/b", "a_b", "a_b_1", `${prefix}a`, `${prefix}b`, prefix];
		const assistant: AssistantMessage = {
			role: "assistant",
			api: "openai-responses",
			provider: "openai",
			model: "gpt-5",
			content: ids.map((id) => ({ type: "toolCall", id, name: "lookup", arguments: {} })),
			usage,
			stopReason: "toolUse",
			timestamp: 1,
		};
		const results = ids.map((id): Message => ({
			role: "toolResult",
			toolCallId: id,
			toolName: "lookup",
			content: [{ type: "text", text: id }],
			isError: false,
			timestamp: 2,
		}));
		const messages: Message[] = [
			{ role: "user", content: "go", timestamp: 0 },
			assistant,
			...[...results].reverse(),
			{ ...assistant, content: assistant.content.slice(0, 1) },
			results[0]!,
		];
		const original = structuredClone(messages);
		const frames = prepareReplayFrames(prepareReplayMessages(messages, model));
		const calls = frames[1]!.message.content as Array<{ id: string }>;
		const replies = frames[2]!.message.content as Array<{ tool_use_id: string; content: string }>;
		const mapped = calls.map((call) => call.id);
		assert.equal(new Set(mapped).size, ids.length);
		for (const id of mapped) assert.match(id, /^[a-zA-Z0-9_-]{1,64}$/u);
		ids.forEach((id, i) => {
			if (/^[a-zA-Z0-9_-]{1,64}$/u.test(id)) assert.equal(mapped[i], id);
		});
		assert.deepEqual(
			replies.map((r) => r.tool_use_id),
			[...mapped].reverse(),
		);
		assert.deepEqual(
			replies.map((r) => r.content),
			[...ids].reverse(),
		);
		// Without a colliding sibling in the next turn, keep the usual mapping.
		assert.equal((frames[3]!.message.content[0] as { id: string }).id, "a_b");
		assert.equal((frames[4]!.message.content[0] as { tool_use_id: string }).tool_use_id, "a_b");
		assert.deepEqual(prepareReplayFrames(prepareReplayMessages(messages, model)), frames);
		assert.deepEqual(messages, original);
	});

	it("normalizes foreign tool call ids and drops foreign reasoning before replay", () => {
		const id = `call_abc|fc_${"x".repeat(400)}`;
		const assistant: AssistantMessage = {
			role: "assistant",
			api: "openai-responses",
			provider: "openai",
			model: "gpt-5",
			content: [
				{ type: "thinking", thinking: "", thinkingSignature: "encrypted" },
				{ type: "thinking", thinking: "inspect the file", thinkingSignature: "foreign-thinking" },
				{ type: "text", text: "checking", textSignature: "foreign-text" },
				{ type: "toolCall", id, name: "read", arguments: { path: "a" }, thoughtSignature: "foreign-tool" },
			],
			usage,
			stopReason: "toolUse",
			timestamp: 1,
		};
		const model = {
			id: "sonnet",
			api: "claude-code",
			provider: "claude-code",
			input: ["text", "image"],
		} as unknown as Model<Api>;
		const messages: Message[] = [
			{ role: "user", content: "go", timestamp: 0 },
			assistant,
			{
				role: "toolResult",
				toolCallId: id,
				toolName: "read",
				content: [{ type: "text", text: "A" }],
				isError: false,
				timestamp: 2,
			},
		];
		const original = structuredClone(messages);
		const prepared = prepareReplayMessages(messages, model);
		const content = (prepared[1] as AssistantMessage).content;
		assert.deepEqual(content[0], { type: "text", text: "checking" });
		assert.equal("thoughtSignature" in content[1]!, false);
		const frames = prepareReplayFrames(prepared);

		const toolUse = frames[1]?.message.content as Array<{ type: string; id: string }>;
		assert.deepEqual(
			toolUse.map((block) => block.type),
			["text", "tool_use"],
		);
		assert.match(toolUse[1]!.id, /^[a-zA-Z0-9_-]{1,64}$/u);
		assert.equal((frames[2]?.message.content[0] as { tool_use_id: string }).tool_use_id, toolUse[1]!.id);
		assert.deepEqual(messages, original);
	});

	it("drops interrupted assistant turns and answers unanswered tool calls", () => {
		const model = {
			id: "sonnet",
			api: "claude-code-stream-json",
			provider: "claude-code",
			input: ["text"],
		} as unknown as Model<Api>;
		const assistant = (
			id: string,
			stopReason: AssistantMessage["stopReason"],
			...calls: string[]
		): AssistantMessage => ({
			role: "assistant",
			api: model.api,
			provider: model.provider,
			model: model.id,
			content: calls.map((call) => ({ type: "toolCall" as const, id: call, name: "bash", arguments: { id } })),
			usage,
			stopReason,
			timestamp: 1,
		});
		const result = (id: string): Message => ({
			role: "toolResult",
			toolCallId: id,
			toolName: "bash",
			content: [{ type: "text", text: id }],
			isError: false,
			timestamp: 2,
		});
		const messages: Message[] = [
			{ role: "user", content: "go", timestamp: 0 },
			assistant("a", "toolUse", "t1", "t2"),
			result("t1"),
			{ role: "system", content: "update", timestamp: 2 },
			assistant("b", "aborted", "t3"),
			result("t3"),
			{ role: "user", content: "it works now", timestamp: 3 },
			assistant("c", "error"),
		];
		const original = structuredClone(messages);

		const prepared = prepareReplayMessages(messages, model);
		assert.deepEqual(
			prepared.map((message) =>
				message.role === "toolResult" ? `result:${message.toolCallId}:${message.isError}` : message.role,
			),
			["user", "assistant", "result:t1:false", "system", "result:t2:true", "user"],
		);
		const frames = prepareReplayFrames(prepared);
		assert.deepEqual(
			frames.map((frame) => frame.type),
			["user", "assistant", "user"],
		);
		assert.deepEqual(
			(frames[2]!.message.content as Array<{ type: string; tool_use_id?: string }>).map(
				(block) => block.tool_use_id ?? block.type,
			),
			["t1", "t2", "text"],
		);
		assert.deepEqual(messages, original);
	});

	it("flattens an error tool result with images to text, as Claude Code sends it", () => {
		const messages: Message[] = [
			{ role: "user", content: "shoot", timestamp: 1 },
			{
				role: "assistant",
				api: "test",
				provider: "claude-code",
				model: "sonnet",
				content: [{ type: "toolCall", id: "t1", name: "codemode", arguments: {} }],
				usage,
				stopReason: "toolUse",
				timestamp: 2,
			},
			{
				role: "toolResult",
				toolCallId: "t1",
				toolName: "codemode",
				content: [
					{ type: "text", text: "Script failed" },
					{ type: "text", text: "[Image saved to a.jpg]" },
					{ type: "image", data: "a", mimeType: "image/jpeg" },
					{ type: "text", text: "Script error" },
				],
				isError: true,
				timestamp: 3,
			},
		];

		const result = prepareReplayFrames(messages)[2]?.message.content[0] as { content: unknown; is_error: boolean };
		assert.equal(result.is_error, true);
		assert.equal(result.content, "Script failed\n[Image saved to a.jpg]\nScript error");
	});

	it("keeps the stored carrier's type, version and shape, which sessions hold", () => {
		const native = { id: "m1", role: "assistant" as const, content: [{ type: "text" as const, text: "hi" }] };
		const answer = { role: "assistant", content: [{ type: "text", text: " hi " }] } as AssistantMessage;
		const ENVIRONMENT = { role: "system", content: "environment" };
		const EFFORT = { role: "system", content: [], output_config: { effort: "high" } };
		const { type, details } = replayCarrierDiagnostic(native, answer, {
			initial: [ENVIRONMENT],
			preceding: [EFFORT],
		});
		assert.equal(type, "claude-code.native-assistant.v1");
		assert.deepEqual(details, {
			carrier: {
				version: 2,
				message: native,
				projection: { text: "hi", toolCalls: [] },
				initialSystemMessages: [ENVIRONMENT],
				precedingSystemMessages: [EFFORT],
			},
		});
	});

	it("reads a carrier of version 1, which doesn't say what its request ended with", () => {
		const environment = { role: "system", content: "environment", output_config: { effort: "medium" } };
		const message = { id: "m1", role: "assistant", content: [{ type: "text", text: "hi", citations: null }] };
		const carrier = {
			version: 1,
			message,
			projection: { text: "hi", toolCalls: [] },
			initialSystemMessages: [environment],
		};
		const diagnostics = [{ type: "claude-code.native-assistant.v1", timestamp: 1, details: { carrier } }];
		const stored = { role: "assistant", content: [{ type: "text", text: "hi" }], diagnostics };
		// As a session's store gives it back.
		const answer = stored as unknown as AssistantMessage;
		assert.deepEqual(replayedAnswerBlocks(answer), message.content);
		assert.deepEqual(initialSystemMessagesOf([answer]), [environment]);
		assert.deepEqual(precedingSystemMessagesOf([answer]), [undefined]);
	});

	it("refuses a history that doesn't end in something to answer", () => {
		assert.throws(
			() => prepareReplayFrames([{ role: "user", content: " ", timestamp: 0 }]),
			/must end in a non-empty/u,
		);
	});
});
