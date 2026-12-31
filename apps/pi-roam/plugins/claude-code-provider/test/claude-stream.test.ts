// A request of Pi's through the whole transport to the fake CLI and back as pi-ai's events, and the request fields that
// depend on the model. Anthropic's events as pi-ai's answer, without a CLI: built block by block, counted, and checked
// against the whole answer.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import {
	type Api,
	createAssistantMessageEventStream,
	type Model,
	type SimpleStreamOptions,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { claudeModelOfRow, fallbackClaudeModels } from "../claude-models.ts";
import {
	claudeExtraBody,
	createClaudeStreamProvider,
	emptyAnswer,
	StreamTranslator,
	streamClaudeTurn,
} from "../claude-stream.ts";
import type { AnthropicStreamEvent, NativeContentBlock, NativeMessage } from "../native-protocol.ts";
import { ANTHROPIC_MODELS, fakeClaudeCommand, testFolder, testPool } from "./claude-fixture.ts";
import {
	type AnthropicAnswer,
	type AnthropicRequest,
	fakeAnthropic,
	loopbackServer,
	plainAnswer,
	requestText,
	sseBody,
} from "./fake-anthropic.ts";

const MODELS = new Map(fallbackClaudeModels(ANTHROPIC_MODELS).map((model) => [model.id, model]));
const OPUS = MODELS.get("claude-opus-5-5")!;

/** A conversation asking for tool `name`. */
function probeContext(name: string): TranscriptContext {
	const messages = [
		{
			role: "system",
			content: "system",
			toolsAdded: [{ name, description: "Probe", parameters: { type: "object" } }],
			timestamp: 0,
		},
		{ role: "user", content: [{ type: "text", text: "Run the probe" }], timestamp: 1 },
	];
	// pi-ai brands the contexts it makes.
	return { messages } as unknown as TranscriptContext;
}

describe("a streamed turn", () => {
	const longName = "mcp__cloudflare_builds__workers_builds_get_build_logs";
	for (const [rule, declared, called, expected] of [
		[
			"passes unknown tool names through",
			"mcp__datadog__aggregate_rum_events",
			() => "mcp__pi__aggregate_rum_events",
			"aggregate_rum_events",
		],
		[
			"maps a discovered tool back to its Pi name",
			longName,
			({ tools }: AnthropicRequest) => tools[0]!.name,
			longName,
		],
	] as const) {
		it(rule, async (t) => {
			const command = await fakeClaudeCommand(await testFolder(t));
			const { url } = await fakeAnthropic(t, (request) => ({
				type: "tool_use",
				id: "tool_fake",
				name: called(request),
				input: { query: "*" },
			}));
			const stream = streamClaudeTurn(testPool(t, url), OPUS, probeContext(declared), {
				env: { PI_CLAUDE_CODE_COMMAND: command },
				cacheRetention: "none",
			});
			const events: string[] = [];
			for await (const { type } of stream) events.push(type);
			const message = await stream.result();
			assert.equal(message.stopReason, "toolUse", message.errorMessage);
			assert.deepEqual(events, ["start", "toolcall_start", "toolcall_delta", "toolcall_end", "done"]);
			// Replay tags answers with the model that answered, not the alias asked for.
			assert.equal(message.responseModel, "claude-opus-5-6");
			assert.deepEqual(message.content, [
				{ type: "toolCall", id: "tool_fake", name: expected, arguments: { query: "*" } },
			]);
			assert.deepEqual(
				message.diagnostics?.map(({ type }) => type),
				["claude-code.native-assistant.v1", "claude-code.turn-relay", "claude-code.rate-limit"],
			);
		});
	}

	it("sends the same prefix after a tool call and in a warm process, so the prompt cache hits", async (t) => {
		const command = await fakeClaudeCommand(await testFolder(t));
		const { url, requests } = await fakeAnthropic(t, (request, turn) =>
			requests.length === 1
				? { type: "tool_use", id: "tool_fake", name: request.tools[0]!.name, input: { query: "*" } }
				: plainAnswer(request, turn),
		);
		const pool = testPool(t, url);
		const { messages } = probeContext("probe");
		const ask = async () => {
			const options = { env: { PI_CLAUDE_CODE_COMMAND: command }, sessionId: "stable" };
			// Read back from JSON, as a session's history is.
			const context = JSON.parse(JSON.stringify({ messages })) as TranscriptContext;
			const answer = await streamClaudeTurn(pool, OPUS, context, options).result();
			assert.equal(answer.errorMessage, undefined);
			messages.push(answer);
			return answer;
		};
		await ask();
		const content = [{ type: "text" as const, text: "found" }];
		const result = { role: "toolResult" as const, toolCallId: "tool_fake", toolName: "probe", content };
		messages.push({ ...result, isError: false, timestamp: 2 });
		await ask();
		messages.push({ role: "user", content: "Again", timestamp: 3 });
		assert.equal((await ask()).responseId, "m_fake_2", "the warm process answered");

		const withoutMarkers = ({ messages: sent }: AnthropicRequest): unknown[] =>
			JSON.parse(JSON.stringify(sent, (key, value) => (key === "cache_control" ? undefined : value)));
		const [first, second, third] = requests.map(withoutMarkers);
		assert.deepEqual(second!.slice(0, first!.length), first);
		assert.deepEqual(third!.slice(0, second!.length), second);
		assert.equal(third!.length, second!.length + 2);
	});

	for (const [rule, partial_json, stop_reason, expected] of [
		["cut off at the output limit", '{"query":"a lon', "max_tokens", "length"],
		["malformed", '{"query":*}', "tool_use", "toolUse"],
		["no object", '["query"]', "tool_use", "toolUse"],
	] as const) {
		it(`keeps an answer whose tool call's arguments are ${rule}, for Pi to tell the model`, async (t) => {
			const usage = { input_tokens: 3, output_tokens: 1 };
			const url = await loopbackServer(t, async (request, response) => {
				const { tools } = JSON.parse(await requestText(request)) as AnthropicRequest;
				const block = { type: "tool_use", id: "t1", name: tools[0]!.name, input: {} };
				response
					.writeHead(200, { "content-type": "text/event-stream" })
					.end(
						sseBody(
							{ type: "message_start", message: { id: "m1", role: "assistant", content: [], usage } },
							{ type: "content_block_start", index: 0, content_block: block },
							{ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json } },
							{ type: "content_block_stop", index: 0 },
							{ type: "message_delta", delta: { stop_reason }, usage },
							{ type: "message_stop" },
						),
					);
			});
			const env = { PI_CLAUDE_CODE_COMMAND: await fakeClaudeCommand(await testFolder(t)) };
			const answer = await streamClaudeTurn(testPool(t, url), OPUS, probeContext("probe"), { env }).result();
			assert.equal(answer.stopReason, expected, answer.errorMessage);
			const [call] = answer.content;
			assert.ok(call?.type === "toolCall");
			assert.deepEqual([call.name, call.arguments], ["probe", {}]);
			assert.ok(call.argumentsError?.endsWith(`Received arguments:\n${partial_json}`), call.argumentsError);
		});
	}

	it("ends as an answer with an error for a model without a route", async (t) => {
		const { claudeCodeRoute: _route, ...bare } = OPUS;
		const message = await streamClaudeTurn(testPool(t), bare, probeContext("probe")).result();
		assert.equal(message.stopReason, "error");
		assert.match(message.errorMessage ?? "", /^Claude Code has no route for the model claude-opus-5-5/u);
	});

	it("is what the provider's requests are", (t) => {
		const provider = createClaudeStreamProvider(testPool(t));
		assert.deepEqual([provider.id, provider.name, provider.getModels()], ["claude-code", "Claude Code", []]);
	});
});

/** A model that takes its effort per message, and can be asked not to think at all. */
const THINKS_OR_NOT = claudeModelOfRow(
	{
		value: "opus-5",
		resolvedModel: "claude-opus-5",
		displayName: "Opus 5",
		description: "",
		supportsAdaptiveThinking: true,
	},
	ANTHROPIC_MODELS,
);

type Reasoning = SimpleStreamOptions["reasoning"];

/** The efforts marked in a request, in order. */
const effortsIn = ({ messages }: AnthropicRequest) => messages.flatMap((each) => each.output_config?.effort ?? []);

/** Fails unless `later` starts with exactly what `earlier` sent, but for cache breakpoints. */
function assertKeepsPrefix(later: AnthropicRequest, earlier: AnthropicRequest): void {
	const plain = ({ messages }: AnthropicRequest): unknown[] =>
		JSON.parse(JSON.stringify(messages, (key, value) => (key === "cache_control" ? undefined : value)));
	const before = plain(earlier);
	assert.deepEqual(plain(later).slice(0, before.length), before);
}

/** A conversation in one session with the fake CLI, asked turn by turn, and the requests it sent. */
async function conversation(t: TestContext) {
	const command = await fakeClaudeCommand(await testFolder(t));
	/** What the next requests get instead of a text. */
	const upcoming: AnthropicAnswer[] = [];
	const { url, requests } = await fakeAnthropic(t, (request, turn) =>
		(upcoming.shift() ?? plainAnswer)(request, turn),
	);
	const pool = testPool(t, url);
	const { messages } = probeContext("probe");
	const ask = async (
		reasoning: Reasoning,
		{ model = OPUS, day = "2026-12-29", signal }: { model?: Model<Api>; day?: string; signal?: AbortSignal } = {},
	) => {
		const options = {
			env: { PI_CLAUDE_CODE_COMMAND: command, FAKE_DATE: day },
			sessionId: "effort",
			...(reasoning && { reasoning }),
			...(signal && { signal }),
		};
		// Read back from JSON, as a session's history is.
		const context = JSON.parse(JSON.stringify({ messages })) as TranscriptContext;
		const answer = await streamClaudeTurn(pool, model, context, options).result();
		if (signal === undefined) assert.equal(answer.errorMessage, undefined);
		messages.push(answer);
		return answer.providerThinkingLevel;
	};
	return {
		messages,
		requests,
		ask,
		say: (content: string) => messages.push({ role: "user", content, timestamp: 2 }),
		/** Lets the next answer be a tool call. */
		callNext: () =>
			upcoming.push(({ tools }) => ({
				type: "tool_use",
				id: `t${requests.length}`,
				name: tools[0]!.name,
				input: {},
			})),
		/** Lets `stop` end the next turn once its request is out. */
		stopNext: (stop: AbortController) =>
			upcoming.push(() => {
				stop.abort();
				return undefined;
			}),
		/** Gives the call of the last answer its result. */
		giveResult: () => {
			const content = [{ type: "text" as const, text: "found" }];
			const toolCallId = `t${requests.length}`;
			messages.push({ role: "toolResult", toolCallId, toolName: "probe", content, isError: false, timestamp: 3 });
		},
	};
}

describe("the effort of a conversation's answers", () => {
	it("is the one asked for, over Claude Code's own, and changes nothing sent before", async (t) => {
		const { requests, ask, say, callNext, giveResult } = await conversation(t);
		const levels = [await ask("max")];
		say("Again");
		callNext();
		levels.push(await ask("low"));
		giveResult();
		// Between tool calls the turn keeps its effort.
		levels.push(await ask("high"));
		say("And now");
		levels.push(await ask("high", { day: "2026-12-30" }));
		say("The same day");
		levels.push(await ask("high", { day: "2026-12-30" }));
		say("Without thinking");
		levels.push(await ask(undefined, { day: "2026-12-30" }));
		assert.deepEqual(levels, ["max", "low", "low", "high", "high", "low"]);
		assert.deepEqual(requests.map(effortsIn), [
			["max"],
			["max", "low"],
			["max", "low"],
			["max", "low", "high"],
			["max", "low", "high"],
			["max", "low", "high", "low"],
		]);
		for (const request of requests) assert.deepEqual(request.output_config, { effort: "low" }, "part of the cache");
		for (const [index, earlier] of requests.slice(0, -1).entries()) assertKeepsPrefix(requests[index + 1]!, earlier);
	});

	it("is marked once thinking is turned on, and its marks come back after a turn without", async (t) => {
		const { requests, ask, say } = await conversation(t);
		const model = THINKS_OR_NOT;
		const levels = [await ask(undefined, { model })];
		say("Think");
		levels.push(await ask("high", { model }));
		say("Don't");
		levels.push(await ask(undefined, { model }));
		say("Think again");
		levels.push(await ask("high", { model }));
		assert.deepEqual(levels, [undefined, "high", undefined, "high"]);
		// Anthropic refuses an effort on a message without thinking.
		assert.deepEqual(requests.map(effortsIn), [[], ["high"], [], ["high"]]);
		assertKeepsPrefix(requests[1]!, requests[0]!);
		assertKeepsPrefix(requests[3]!, requests[1]!);
	});

	it("stays the turn's when a compaction between its tool calls removes the mark", async (t) => {
		const { messages, requests, ask, say, callNext, giveResult } = await conversation(t);
		await ask("low");
		say("Think hard");
		callNext();
		await ask("max");
		giveResult();
		callNext();
		await ask("max");
		giveResult();
		// What is left after Pi's compaction: the system message, a summary, the last call and its result.
		messages.splice(1, messages.length - 3, { role: "user", content: "Summary", timestamp: 4 });
		assert.equal(await ask("max"), "max");
		assert.deepEqual(effortsIn(requests.at(-1)!), ["low", "max"]);
	});

	it("starts anew when a compaction leaves no answer", async (t) => {
		const { messages, requests, ask } = await conversation(t);
		await ask("low");
		messages.splice(1, messages.length, { role: "user", content: "Summary", timestamp: 4 });
		assert.equal(await ask("max"), "max");
		assert.deepEqual(effortsIn(requests.at(-1)!), ["max"]);
	});

	it("follows a change to a model without marks and back, also between tool calls", async (t) => {
		const { requests, ask, say, callNext, giveResult } = await conversation(t);
		const model = MODELS.get("claude-sonnet-5")!;
		await ask("low");
		say("Another model");
		callNext();
		await ask("max", { model });
		const toolsOf = ({ tools }: AnthropicRequest) => tools.map(({ name }) => name);
		// Later tool changes have their native form only where the model takes it.
		assert.deepEqual(requests.map(toolsOf), [["mcp__pi__probe", "__pi_deferred_placeholder__"], ["mcp__pi__probe"]]);
		// Its own effort is at the top. Claude Code's mark is made the same.
		assert.deepEqual(requests.at(-1)!.output_config, { effort: "max" });
		assert.deepEqual(effortsIn(requests.at(-1)!), ["max"]);
		giveResult();
		assert.equal(await ask("high"), "high");
		assert.deepEqual(effortsIn(requests.at(-1)!), ["low", "high"]);
	});

	it("is marked again after a turn that was aborted", async (t) => {
		const { messages, requests, ask, say, stopNext } = await conversation(t);
		await ask("low");
		say("Think");
		const stop = new AbortController();
		stopNext(stop);
		await ask("high", { signal: stop.signal });
		assert.deepEqual([messages.at(-1), requests.length], [{ ...messages.at(-1), stopReason: "aborted" }, 2]);
		say("I said think");
		assert.equal(await ask("high"), "high");
		assert.deepEqual(effortsIn(requests.at(-1)!), ["low", "high"]);
		assertKeepsPrefix(requests.at(-1)!, requests[0]!);
	});

	it("is none for a model that thinks by a budget", async (t) => {
		const { requests, ask } = await conversation(t);
		assert.equal(await ask("high", { model: MODELS.get("claude-haiku-4-5-20251001")! }), undefined);
		const [request] = requests;
		assert.deepEqual([request!.output_config, effortsIn(request!)], [undefined, []]);
		assert.deepEqual(request!.thinking, { type: "enabled", budget_tokens: 16_384, display: "summarized" });
	});

	it("is added at the end of a conversation from before efforts were marked", async (t) => {
		const command = await fakeClaudeCommand(await testFolder(t));
		const { url, requests } = await fakeAnthropic(t);
		const { messages } = probeContext("probe");
		const environment = { role: "system", content: "# Environment", output_config: { effort: "medium" } };
		const native = { id: "old", role: "assistant", content: [{ type: "text", text: "old" }] };
		const carrier = {
			version: 1,
			message: native,
			projection: { text: "old", toolCalls: [] },
			initialSystemMessages: [environment],
		};
		const diagnostics = [{ type: "claude-code.native-assistant.v1", timestamp: 1, details: { carrier } }];
		const { api, provider, id: model } = OPUS;
		const old = { role: "assistant", content: native.content, api, provider, model, stopReason: "stop", diagnostics };
		// As a session's store gives it back.
		messages.push(old as unknown as (typeof messages)[number], { role: "user", content: "New", timestamp: 2 });
		const options = { env: { PI_CLAUDE_CODE_COMMAND: command }, reasoning: "high" as const };
		const answer = await streamClaudeTurn(
			testPool(t, url),
			OPUS,
			{ messages } as TranscriptContext,
			options,
		).result();
		assert.equal(answer.errorMessage, undefined);
		assert.equal(answer.providerThinkingLevel, "high");
		const [, first, , , ...added] = requests[0]!.messages;
		assert.equal(first!.output_config?.effort, "medium", "its thinking was signed after this one");
		assert.deepEqual(added.at(-1), { role: "system", content: [], output_config: { effort: "high" } });
	});
});

describe("the request fields Claude Code has no option for", () => {
	const modelOf = (id: string) => MODELS.get(id)!;

	it("ask for summarized adaptive thinking at the level's effort", () => {
		const tools = [{ name: "mcp__pi__probe" }];
		assert.deepEqual(claudeExtraBody(modelOf("claude-sonnet-5"), tools, { reasoning: "minimal", maxTokens: 9 }), {
			tools,
			max_tokens: 9,
			thinking: { type: "adaptive", display: "summarized" },
			output_config: { effort: "low" },
		});
	});

	it("ask for a budget of thinking, and no effort, where the model doesn't think adaptively", () => {
		const haiku = modelOf("claude-haiku-4-5-20251001");
		const ask = (options: Parameters<typeof claudeExtraBody>[2]) => claudeExtraBody(haiku, [], options);
		const thinking = (budget_tokens: number) => ({ type: "enabled", budget_tokens, display: "summarized" });
		assert.deepEqual(ask({ reasoning: "medium" }), { tools: [], thinking: thinking(8192) });
		assert.deepEqual(ask({ reasoning: "max" }), { tools: [], thinking: thinking(16_384) });
		assert.deepEqual(ask({ reasoning: "low", thinkingBudgets: { low: 4000 } }), {
			tools: [],
			thinking: thinking(4000),
		});
		// The budget comes on top of the answer's cap, within the model's own.
		assert.deepEqual(ask({ reasoning: "low", maxTokens: 2000 }), {
			tools: [],
			max_tokens: 4048,
			thinking: thinking(2048),
		});
		// Anthropic takes no budget under 1024.
		assert.deepEqual(ask({ reasoning: "minimal", maxTokens: 9 }), {
			tools: [],
			max_tokens: 1033,
			thinking: thinking(1024),
		});
		assert.deepEqual(ask({ reasoning: "high", maxTokens: haiku.maxTokens }), {
			tools: [],
			max_tokens: haiku.maxTokens,
			thinking: thinking(16_384),
		});
	});

	it("disable thinking where the model takes that", () => {
		for (const id of ["claude-haiku-4-5-20251001", "claude-sonnet-5"]) {
			assert.deepEqual(claudeExtraBody(modelOf(id), []), {
				tools: [],
				thinking: { type: "disabled" },
				context_management: { edits: [] },
			});
		}
	});

	it("ask for the lowest effort where it doesn't (issue #2)", () => {
		const standIn = {
			value: "default",
			resolvedModel: "claude-opus-5-5[1m]",
			displayName: "Default",
			description: "",
		};
		const models = [
			modelOf("claude-opus-5-5"),
			modelOf("claude-fable-5-1"),
			claudeModelOfRow(standIn, ANTHROPIC_MODELS),
		];
		for (const model of models) {
			assert.deepEqual(claudeExtraBody(model, []), {
				tools: [],
				thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
				output_config: { effort: "low" },
			});
		}
	});
});

const MODEL = fallbackClaudeModels(ANTHROPIC_MODELS)[0]!;
const USAGE = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 };

const whole = (content: NativeContentBlock[], stop_reason = "end_turn"): NativeMessage => ({
	id: "m1",
	role: "assistant",
	content,
	stop_reason,
});

/** Runs `events`, then the end with `message`; the answer and the types of the events told. */
async function translate(events: AnthropicStreamEvent[], message: NativeMessage) {
	const stream = createAssistantMessageEventStream();
	const answer = emptyAnswer(MODEL);
	const translator = new StreamTranslator(MODEL, answer, stream, new Map());
	for (const event of events) translator.translate(event);
	translator.finish(message, USAGE, undefined);
	stream.push({ type: "done", reason: "stop", message: answer });
	const told: string[] = [];
	for await (const { type } of stream) told.push(type);
	return { answer, told };
}

const THINKING_AND_TEXT: AnthropicStreamEvent[] = [
	{ type: "message_start", message: { id: "m1", model: "claude-opus-5-6", role: "assistant", content: [] } },
	{ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
	{ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hm" } },
	{ type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "signed" } },
	{ type: "content_block_stop", index: 0 },
	{ type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
	{ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "ok" } },
	{ type: "content_block_stop", index: 1 },
];
const THINKING_BLOCK: NativeContentBlock = { type: "thinking", thinking: "hm", signature: "signed" };

describe("the stream translator", () => {
	it("builds the streamed answer with its signature, model and counted usage", async () => {
		const { answer, told } = await translate(
			THINKING_AND_TEXT,
			whole([THINKING_BLOCK, { type: "text", text: "ok" }]),
		);
		assert.deepEqual(answer.content, [
			{ type: "thinking", thinking: "hm", thinkingSignature: "signed" },
			{ type: "text", text: "ok" },
		]);
		assert.deepEqual(
			[answer.stopReason, answer.rawStopReason, answer.responseId, answer.responseModel],
			["stop", "end_turn", "m1", "claude-opus-5-6"],
		);
		const { input, output, cacheRead, cacheWrite, totalTokens, cost } = answer.usage;
		assert.deepEqual([input, output, cacheRead, cacheWrite, totalTokens], [10, 5, 100, 20, 135]);
		assert.ok(cost.total > 0);
		assert.deepEqual(told, [
			"thinking_start",
			"thinking_delta",
			"thinking_end",
			"text_start",
			"text_delta",
			"text_end",
			"done",
		]);
	});

	it("tells an answer that came whole as a stream, its redacted thinking without a delta", async () => {
		const { answer, told } = await translate(
			[],
			whole([
				{ type: "redacted_thinking", data: "opaque" },
				{ type: "text", text: "ok" },
			]),
		);
		const redacted = { thinking: "[Reasoning redacted]", thinkingSignature: "opaque", redacted: true };
		assert.deepEqual(answer.content, [
			{ type: "thinking", ...redacted },
			{ type: "text", text: "ok" },
		]);
		assert.deepEqual(told, ["thinking_start", "thinking_end", "text_start", "text_delta", "text_end", "done"]);
	});

	it("refuses an answer that differs from its stream", async () => {
		const other = whole([THINKING_BLOCK, { type: "text", text: "other" }]);
		await assert.rejects(translate(THINKING_AND_TEXT, other), {
			message: "Claude Code final response differs from its incremental stream",
		});
	});

	for (const [reason, stopReason, errorMessage] of [
		["max_tokens", "length", undefined],
		["refusal", "error", "The model refused to complete the request"],
		["new_reason", "error", "Unhandled Claude Code stop reason: new_reason"],
	] as const) {
		it(`takes the stop reason ${reason} for ${stopReason}`, async () => {
			const { answer } = await translate([], whole([{ type: "text", text: "ok" }], reason));
			assert.deepEqual([answer.stopReason, answer.errorMessage], [stopReason, errorMessage]);
		});
	}
});
