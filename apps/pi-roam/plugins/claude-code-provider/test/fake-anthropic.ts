// Stands in for Anthropic's Messages API on loopback, behind the relay: it answers what Claude Code asks, keeps what it
// was asked, and refuses what must never reach the real one.

import { once } from "node:events";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import type { AnthropicStreamEvent, NativeContentBlock, WireMessage } from "../native-protocol.ts";

const USAGE = { input_tokens: 3, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

/** A request as it left the relay. */
export type AnthropicRequest = {
	readonly model: string;
	readonly messages: readonly WireMessage[];
	readonly tools: readonly { readonly name: string }[];
	readonly [field: string]: unknown;
};

type AnswerBlock = NativeContentBlock | undefined;

/** What to answer `request`, the `turn`th of its process, and when; `undefined`: overloaded (529). */
export type AnthropicAnswer = (request: AnthropicRequest, turn: number) => AnswerBlock | Promise<AnswerBlock>;

/** `events` as Anthropic streams them. */
export function sseBody(...events: readonly object[]): string {
	return events
		.map((event) => `event: ${"type" in event ? event.type : ""}\ndata: ${JSON.stringify(event)}\n\n`)
		.join("");
}

/** The stream of an answer of `block`. */
function answerEvents(block: NativeContentBlock, turn: number): AnthropicStreamEvent[] {
	const id = turn === 1 ? "m_fake" : `m_fake_${turn}`;
	const deltas: Extract<AnthropicStreamEvent, { type: "content_block_delta" }>["delta"][] = [];
	let start = block;
	if (block.type === "text") {
		start = { ...block, text: "" };
		deltas.push({ type: "text_delta", text: block.text });
	} else if (block.type === "tool_use") {
		start = { ...block, input: {} };
		deltas.push({ type: "input_json_delta", partial_json: JSON.stringify(block.input) });
	}
	return [
		{
			type: "message_start",
			message: { id, model: "claude-opus-5-6", role: "assistant", content: [], usage: USAGE },
		},
		{ type: "content_block_start", index: 0, content_block: start },
		...deltas.map((delta) => ({ type: "content_block_delta" as const, index: 0, delta })),
		{ type: "content_block_stop", index: 0 },
		{
			type: "message_delta",
			delta: { stop_reason: block.type === "tool_use" ? "tool_use" : "end_turn" },
			usage: USAGE,
		},
		{ type: "message_stop" },
	];
}

/** Why Pi must not have sent the request `text`; `undefined` for a good one. */
function requestProblem(text: string): string | undefined {
	if (text.includes("<system-reminder>")) return "a reminder of Claude Code's was sent on";
	const breakpoints = text.split('"cache_control":{').length - 1;
	return breakpoints > 4
		? `A maximum of 4 blocks with cache_control may be provided. Found ${breakpoints}.`
		: undefined;
}

/** "ok", then "ok2" for the second turn of a process: a test sees which process answered. */
export const plainAnswer: AnthropicAnswer = (_request, turn) => ({
	type: "text",
	text: turn === 1 ? "ok" : `ok${turn}`,
});

/** Answers every request on loopback with `listener`, until the test ends; its address. */
export async function loopbackServer(t: TestContext, listener: http.RequestListener): Promise<string> {
	const server = http.createServer(listener);
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(async () => {
		server.close();
		server.closeAllConnections();
	});
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The body of `request`, whole. */
export async function requestText(request: http.IncomingMessage): Promise<string> {
	let text = "";
	for await (const chunk of request.setEncoding("utf8")) text += chunk;
	return text;
}

/** An Anthropic that gives `answer`, and the requests it got. */
export async function fakeAnthropic(t: TestContext, answer: AnthropicAnswer = plainAnswer) {
	const requests: AnthropicRequest[] = [];
	const url = await loopbackServer(t, async (request, response) => {
		const text = await requestText(request);
		const body = JSON.parse(text) as AnthropicRequest;
		requests.push(body);
		const message = requestProblem(text);
		if (message !== undefined) {
			const error = { type: "invalid_request_error", message };
			response.writeHead(400).end(JSON.stringify({ type: "error", error }));
			return;
		}
		const turn = Number(request.headers["x-fake-turn"]);
		const block = await answer(body, turn);
		if (block === undefined) {
			response.writeHead(529).end();
			return;
		}
		response.writeHead(200, { "content-type": "text/event-stream", "request-id": "req_fake" });
		response.end(sseBody(...answerEvents(block, turn)));
	});
	return { url, requests };
}
