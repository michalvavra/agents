// The local HTTP relay between a Claude Code process and Anthropic. Pi owns the agent loop, so each turn may send one
// request: the relay forwards the first, rewritten with Pi's history, and refuses any other (Claude Code tries again on
// its own after a tool call). It listens on loopback only, under a random path, and forwards to HTTPS, or to loopback in
// tests.
//
// It captures the answer Anthropic streams as it passes through, before Claude Code interprets it. That is the source of
// truth for a turn, since Claude Code may report a boundary or an error of its own after a complete answer.

import { randomBytes } from "node:crypto";
import { once } from "node:events";
import * as http from "node:http";
import * as https from "node:https";
import type { AddressInfo } from "node:net";
import { reportError } from "@earendil-works/pi-roam/v1";
import { parseToolCallArguments } from "@earendil-works/pi-roam/v1/worker";
import { redactedErrorText } from "../../shared/secret-redaction.ts";
import type { AnthropicStreamEvent, NativeMessage } from "./native-protocol.ts";

/** One Claude Code process's relay, for all its turns, one at a time. */
export class ClaudeTurnRelay {
	readonly #upstream: URL;
	readonly #path = `/turn/${randomBytes(32).toString("base64url")}`;
	readonly #server: http.Server;
	/** What the request under way holds open: destroyed when its turn ends. */
	readonly #streams = new Set<{ destroy(error?: Error): unknown }>();
	readonly #active = new Set<Promise<void>>();
	#turn: RelayTurn | undefined;
	#closed = false;

	/** A relay to `upstream`; whoever waits for a turn bounds its time. Throws for an address it won't use. */
	constructor(upstream: string) {
		this.#upstream = checkedUpstream(upstream);
		this.#server = http.createServer((request, response) => {
			const handling = this.#handle(request, response)
				.catch((error: unknown) => {
					// Any program on this machine may send a request: a surprise in one costs that request, not the worker.
					response.destroy();
					reportError("claude-code-provider: the relay failed at a request", redactedErrorText(error));
				})
				.finally(() => this.#active.delete(handling));
			this.#active.add(handling);
		});
	}

	/** Listens; answers the address Claude Code takes as Anthropic's. */
	async start(): Promise<string> {
		this.#server.listen(0, "127.0.0.1");
		// Rejects when the server can't listen.
		await once(this.#server, "listening");
		// A TCP server's address is no pipe's name.
		const { port } = this.#server.address() as AddressInfo;
		return `http://127.0.0.1:${port}${this.#path}`;
	}

	/** Lets one more request through, as part of the turn answered. */
	beginTurn(options: RelayTurnOptions = {}): RelayTurn {
		if (this.#closed) throw new Error("Claude Code turn relay is closed");
		if (this.#active.size > 0) throw new Error("Claude Code turn relay still has an active request");
		this.#turn = new RelayTurn(options);
		return this.#turn;
	}

	/** Ends the current turn: its request is cut off, at Anthropic too, and none is taken until the next one. */
	finishTurn(): void {
		if (this.#turn === undefined || this.#turn.finished) return;
		this.#turn.finished = true;
		for (const stream of this.#streams) stream.destroy(new Error("Claude Code request aborted"));
		this.#streams.clear();
		this.#server.closeAllConnections();
	}

	/** Waits for the requests under way. */
	async settled(): Promise<void> {
		await Promise.allSettled(this.#active);
	}

	/** Ends the turn and stops listening. */
	async close(): Promise<void> {
		this.#closed = true;
		this.finishTurn();
		if (this.#server.listening) {
			this.#server.close();
			this.#server.closeAllConnections();
			await once(this.#server, "close");
		}
		await this.settled();
	}

	async #handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
		// `null` for an address that is none, which Node hands on as it came.
		const url = URL.parse(request.url ?? "/", "http://127.0.0.1");
		if (url === null) {
			response.writeHead(400).end();
			return;
		}
		// A page in a browser sends an origin; Claude Code doesn't.
		if (request.method !== "POST" || url.pathname !== `${this.#path}/v1/messages` || request.headers.origin) {
			response.writeHead(404).end();
			return;
		}
		const turn = this.#turn;
		if (turn === undefined || turn.finished || turn.used) {
			if (turn !== undefined) turn.denied += 1;
			const error = { type: "invalid_request_error", message: "PI_CLAUDE_CODE_TURN_RELAY_CONSUMED" };
			response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error }));
			return;
		}
		turn.used = true;
		this.#streams.add(request);
		this.#streams.add(response);
		try {
			await this.#forward(turn, url.search, request, response);
		} catch (error) {
			turn.failure = describeRelayFailure(error);
			if (response.headersSent) response.destroy();
			else response.writeHead(turn.finished ? 499 : 502).end();
		} finally {
			this.#streams.delete(request);
			this.#streams.delete(response);
		}
	}

	/** Sends `turn`'s request on and its answer back, captured on the way. */
	async #forward(
		turn: RelayTurn,
		search: string,
		request: http.IncomingMessage,
		response: http.ServerResponse,
	): Promise<void> {
		const { rewrite } = turn.options;
		const received = await readRequestBody(request);
		const { body, betas } = rewrite === undefined ? { body: received, betas: [] } : rewrite(received);
		if (turn.finished) return;

		const headers = keptHeaders(request.headers, STRIPPED_REQUEST_HEADERS);
		// The capture reads the stream as it comes.
		headers["accept-encoding"] = "identity";
		headers["content-length"] = body.length;
		if (betas.length > 0) headers["anthropic-beta"] = mergedBetas(request.headers["anthropic-beta"], betas);
		const transport = this.#upstream.protocol === "https:" ? https : http;
		const upstreamRequest = transport.request({
			protocol: this.#upstream.protocol,
			hostname: this.#upstream.hostname.replace(/^\[|\]$/gu, ""),
			port: this.#upstream.port || undefined,
			method: "POST",
			path: `${this.#upstream.pathname.replace(/\/$/u, "")}/v1/messages${search}`,
			headers,
		});
		// Ending the turn destroys the request with an error, also when nobody waits for its answer any more.
		upstreamRequest.on("error", () => {});
		this.#streams.add(upstreamRequest);
		try {
			upstreamRequest.end(body);
			// Rejects when the connection fails first; the event has one argument, the response.
			const [upstreamResponse] = (await once(upstreamRequest, "response")) as [http.IncomingMessage];
			this.#streams.add(upstreamResponse);
			await this.#relayAnswer(turn, upstreamResponse, response);
			this.#streams.delete(upstreamResponse);
		} catch (error) {
			turn.upstreamFailed = turn.status === undefined && !turn.finished;
			throw error;
		} finally {
			this.#streams.delete(upstreamRequest);
			upstreamRequest.destroy();
		}
	}

	async #relayAnswer(
		turn: RelayTurn,
		upstreamResponse: http.IncomingMessage,
		response: http.ServerResponse,
	): Promise<void> {
		const { statusCode = 502, headers } = upstreamResponse;
		turn.status = statusCode;
		turn.requestId = String(headers["request-id"] ?? headers["x-request-id"] ?? "") || undefined;
		response.writeHead(statusCode, { ...keptHeaders(headers, STRIPPED_RESPONSE_HEADERS), connection: "close" });
		for await (const data of upstreamResponse) {
			// A response without an encoding set gives Buffers.
			const chunk = data as Buffer;
			if (statusCode === 200) turn.capture.feed(chunk);
			else if (turn.errorBody.length < ERROR_BODY_BYTES) {
				turn.errorBody = Buffer.concat([turn.errorBody, chunk]).subarray(0, ERROR_BODY_BYTES);
			}
			if (!response.write(chunk)) await waitForDrain(response);
		}
		if (statusCode === 200) turn.capture.finish();
		response.end();
	}
}

/** `address` as an upstream: HTTPS, or HTTP on this machine for tests. Throws for any other. */
function checkedUpstream(address: string): URL {
	const url = new URL(address);
	const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
	const secure = url.protocol === "https:" || (url.protocol === "http:" && loopback);
	if (!secure || url.username || url.password || url.search || url.hash) {
		throw new Error("Claude Code upstream must be HTTPS or a loopback HTTP fixture");
	}
	return url;
}

/** Headers of one connection, not of the request: Node makes the upstream's own. */
const STRIPPED_REQUEST_HEADERS = new Set([
	"host",
	"connection",
	"content-length",
	"transfer-encoding",
	"proxy-authorization",
	"proxy-connection",
	"accept-encoding",
]);

const STRIPPED_RESPONSE_HEADERS = new Set(["connection", "transfer-encoding", "server", "date"]);

function keptHeaders(headers: http.IncomingHttpHeaders, stripped: ReadonlySet<string>): http.OutgoingHttpHeaders {
	return Object.fromEntries(
		Object.entries(headers).filter(([name, value]) => value !== undefined && !stripped.has(name)),
	);
}

/** The `anthropic-beta` header `existing` with `added`, each once. */
function mergedBetas(existing: string | string[] | undefined, added: readonly string[]): string {
	const own = [existing ?? []].flat().flatMap((value) => value.split(","));
	return [...new Set([...own.map((value) => value.trim()).filter(Boolean), ...added])].join(",");
}

async function readRequestBody(request: http.IncomingMessage): Promise<Buffer> {
	const chunks: Buffer[] = [];
	// A request without an encoding set gives Buffers.
	for await (const chunk of request) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks);
}

/** The most kept of an error answer's body. */
const ERROR_BODY_BYTES = 65_536;

/** Waits until `response` takes more; rejects when Claude Code is gone. */
async function waitForDrain(response: http.ServerResponse): Promise<void> {
	const settled = new AbortController();
	const { signal } = settled;
	try {
		await Promise.race([
			once(response, "drain", { signal }),
			once(response, "close", { signal }).then(() => {
				throw new Error("Claude Code disconnected from the turn relay");
			}),
		]);
	} finally {
		settled.abort();
	}
}

/**
 * A relay failure in words, with what Node keeps outside `message`: a connection error's reason is its `code`, and an
 * attempt at every address of a host fails with an `AggregateError` without a message.
 */
export function describeRelayFailure(error: unknown): string {
	if (!(error instanceof Error)) return "UnknownError";
	let text = error.message ? `${error.name}: ${error.message}` : error.name;
	if ("code" in error && typeof error.code === "string" && !text.includes(error.code)) text += ` (${error.code})`;
	if (error instanceof AggregateError && error.errors.length > 0) {
		text += ` [${error.errors.map(describeRelayFailure).join("; ")}]`;
	}
	return text;
}

/** What a turn does with its one request. */
type RelayTurnOptions = {
	readonly onEvent?: (event: AnthropicStreamEvent) => void;
	/** Claude Code's request `body` as it is to go out, with the betas it needs then. */
	readonly rewrite?: (body: Buffer) => { readonly body: Buffer; readonly betas: readonly string[] };
};

/** One turn's request through the relay: what became of it so far. */
export class RelayTurn {
	readonly options: RelayTurnOptions;
	readonly capture: AnthropicCapture;
	/** Its one request came. */
	used = false;
	/** How many more came, and were refused. */
	denied = 0;
	/** No request is taken any more. */
	finished = false;
	/** Anthropic's HTTP status. */
	status: number | undefined;
	requestId: string | undefined;
	/** Why the relay itself failed. */
	failure: string | undefined;
	/** The connection to Anthropic failed before any status. */
	upstreamFailed = false;
	/** The start of an answer that is no success. */
	errorBody: Buffer = Buffer.alloc(0);

	/** A turn no request came for yet. */
	constructor(options: RelayTurnOptions) {
		this.options = options;
		this.capture = new AnthropicCapture(options.onEvent);
	}

	/** What Anthropic said went wrong; empty when it said nothing. */
	errorText(): string {
		if (this.capture.error !== undefined) return this.capture.error.text;
		const text = this.errorBody.toString("utf8");
		try {
			// Anthropic's error body, or a proxy's page: the message is checked.
			const payload = JSON.parse(text) as { error?: { message?: unknown } } | null;
			return typeof payload?.error?.message === "string" ? payload.error.message : text;
		} catch {
			return text;
		}
	}
}

/** Reads Anthropic's event stream into a message, handing each event on as it comes. */
class AnthropicCapture {
	/** The answer so far. */
	message: NativeMessage | undefined;
	/** The stream ended the way a whole answer does. */
	complete = false;
	/** An error sent within a successful (HTTP 200) stream. */
	error: { readonly type: string | undefined; readonly text: string } | undefined;
	readonly #onEvent: ((event: AnthropicStreamEvent) => void) | undefined;
	readonly #decoder = new TextDecoder();
	/** Tool calls' arguments as far as they came, by content index. */
	readonly #partialInputs = new Map<number, string>();
	#pending = "";

	/** Tells `onEvent` each event, after it is applied. */
	constructor(onEvent?: (event: AnthropicStreamEvent) => void) {
		this.#onEvent = onEvent;
	}

	/** Reads the next bytes. Throws for an event that is no JSON. */
	feed(chunk: Uint8Array): void {
		this.#read(this.#decoder.decode(chunk, { stream: true }));
	}

	/** Reads what the decoder still holds at the stream's end. */
	finish(): void {
		this.#read(this.#decoder.decode());
	}

	#read(text: string): void {
		const { frames, rest } = splitSseFrames(this.#pending + text);
		this.#pending = rest;
		for (const data of frames) {
			if (data === "" || data === "[DONE]") continue;
			// Anthropic's API, over HTTPS: its events are taken as documented.
			const event = JSON.parse(data) as AnthropicStreamEvent;
			this.#apply(event);
			this.#onEvent?.(event);
		}
	}

	#apply(event: AnthropicStreamEvent): void {
		switch (event.type) {
			case "message_start":
				this.message = structuredClone(event.message);
				break;
			case "content_block_start":
				if (this.message) this.message.content[event.index] = structuredClone(event.content_block);
				break;
			case "content_block_delta":
				this.#applyDelta(event.index, event.delta);
				break;
			case "content_block_stop":
				this.#endBlock(event.index);
				break;
			case "message_delta":
				if (this.message === undefined) break;
				Object.assign(this.message, event.delta);
				// The delta has only the counts that changed; the start had the others.
				if (event.usage) this.message.usage = { ...this.message.usage, ...event.usage } as NativeMessage["usage"];
				break;
			case "message_stop":
				this.complete = !!this.message?.stop_reason && this.#partialInputs.size === 0;
				break;
			case "error": {
				const { type, message } = event.error ?? {};
				this.error = { type, text: [type, message].filter(Boolean).join(": ") || "unknown stream error" };
				break;
			}
		}
	}

	#applyDelta(index: number, delta: Extract<AnthropicStreamEvent, { type: "content_block_delta" }>["delta"]): void {
		const block = this.message?.content[index];
		if (block === undefined) return;
		if (delta.type === "text_delta" && block.type === "text") block.text += delta.text;
		else if (delta.type === "thinking_delta" && block.type === "thinking") block.thinking += delta.thinking;
		else if (delta.type === "signature_delta" && block.type === "thinking") {
			block.signature = (block.signature ?? "") + delta.signature;
		} else if (delta.type === "input_json_delta" && block.type === "tool_use") {
			this.#partialInputs.set(index, (this.#partialInputs.get(index) ?? "") + delta.partial_json);
		}
	}

	#endBlock(index: number): void {
		const block = this.message?.content[index];
		const raw = this.#partialInputs.get(index);
		if (block?.type !== "tool_use" || raw === undefined) return;
		// The model wrote it, and the output limit may have cut it off: such an input is `{}`, as pi-ai has it, and the
		// answer stays whole. The model hears what was wrong from Pi (`argumentsError`).
		block.input = parseToolCallArguments(raw).arguments;
		this.#partialInputs.delete(index);
	}
}

/** The text of each server-sent event's `data` in a stream, and whatever has not ended yet. */
function splitSseFrames(text: string): { readonly frames: string[]; readonly rest: string } {
	const parts = text.split(/\r?\n\r?\n/u);
	const rest = parts.pop() ?? "";
	const frames = parts.map((frame) =>
		frame
			.split(/\r?\n/u)
			.filter((line) => line.startsWith("data:"))
			.map((line) => line.slice(5).trimStart())
			.join("\n"),
	);
	return { frames, rest };
}
