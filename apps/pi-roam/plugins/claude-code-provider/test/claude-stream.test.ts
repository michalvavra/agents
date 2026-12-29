// A request of Pi's through the whole transport to the fake CLI and back as pi-ai's events, and the request fields that
// depend on the model.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { claudeCodeRouteOf, claudeModelOfRow, fallbackClaudeModels } from "../claude-models.ts";
import { claudeExtraBody, createClaudeStreamProvider, streamClaudeTurn } from "../claude-stream.ts";
import { ANTHROPIC_MODELS, fakeClaudeCommand, testFolder, testPool } from "./claude-fixture.ts";
import { type AnthropicRequest, fakeAnthropic, plainAnswer } from "./fake-anthropic.ts";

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

describe("the request fields Claude Code has no option for", () => {
	const routeOf = (id: string) => claudeCodeRouteOf(MODELS.get(id)!);

	it("ask for summarized adaptive thinking at the level's effort", () => {
		const tools = [{ name: "mcp__pi__probe" }];
		assert.deepEqual(claudeExtraBody(routeOf("claude-sonnet-5"), tools, { reasoning: "minimal", maxTokens: 9 }), {
			tools,
			max_tokens: 9,
			thinking: { type: "adaptive", display: "summarized" },
			output_config: { effort: "low" },
		});
	});

	it("disable thinking where the model takes that", () => {
		for (const id of ["claude-haiku-4-5-20251001", "claude-sonnet-5"]) {
			assert.deepEqual(claudeExtraBody(routeOf(id), []), {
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
		const routes = [
			routeOf("claude-opus-5-5"),
			routeOf("claude-fable-5-1"),
			claudeModelOfRow(standIn, ANTHROPIC_MODELS).claudeCodeRoute,
		];
		for (const route of routes) {
			assert.deepEqual(claudeExtraBody(route, []), {
				tools: [],
				thinking: { type: "adaptive" },
				output_config: { effort: "low" },
			});
		}
	});
});
