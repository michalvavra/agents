// Pi Roam's tools for agy: an MCP server on the loopback interface, with a secret route per agy process. A tools/call
// parks: its HTTP response stays open while Pi Roam runs the tool as the model's own call, and the next stream call
// answers it (agy-stream.ts).

import { randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import type { JsonObject, Tool } from "@earendil-works/pi-roam/v1/worker";
import { fieldsOf } from "./acp-updates.ts";
import type { AgyBridgeConfig } from "./agy-home.ts";
import { TRANSPORT_CLOSED } from "./own.ts";

/** One content item of a tool's result, as MCP has it. */
export type McpContent =
	| { readonly type: "text"; readonly text: string }
	| { readonly type: "image"; readonly data: string; readonly mimeType: string };

/** A tool's result, as MCP has it. */
export type McpToolResult = { readonly content: readonly McpContent[]; readonly isError?: boolean };

/** A tools/call waiting for Pi Roam's result. */
export type ParkedCall = {
	/** The id Pi Roam sees; its tool result names it. */
	readonly toolCallId: string;
	readonly name: string;
	readonly args: JsonObject;
};

/** The header that carries the route's token once more: a leaked address alone opens nothing. */
const TOKEN_HEADER = "x-pi-roam-token";

/** The MCP server of every agy process of one worker. It listens from its first route until it is closed. */
export class ToolBridge {
	readonly #routes = new Map<string, ToolRoute>();
	#listening: Promise<http.Server> | undefined;
	#closed = false;

	/** Opens a route that serves `tools`. Rejects when the server can't listen; the next call tries again. */
	async openRoute(tools: readonly Tool[]): Promise<ToolRoute> {
		const address = (await this.#listen()).address();
		if (this.#closed) throw new Error(TRANSPORT_CLOSED);
		if (address === null || typeof address === "string") throw new Error("The tool bridge has no port.");
		const token = randomBytes(16).toString("hex");
		const config = {
			url: `http://127.0.0.1:${address.port}/mcp/${token}`,
			headers: { [TOKEN_HEADER]: token },
			tools: tools.map(({ name }) => name),
		};
		const route = new ToolRoute(config, tools, () => this.#routes.delete(token));
		this.#routes.set(token, route);
		return route;
	}

	/** Closes every route and the server with its connections, for good. */
	async close(): Promise<void> {
		this.#closed = true;
		for (const route of [...this.#routes.values()]) route.close();
		// One that failed to listen has nothing to close.
		const server = await this.#listening?.catch(() => undefined);
		this.#listening = undefined;
		if (server === undefined) return;
		const closed = Promise.withResolvers<void>();
		server.close(() => closed.resolve());
		server.closeAllConnections();
		await closed.promise;
	}

	#listen(): Promise<http.Server> {
		if (this.#closed) return Promise.reject(new Error(TRANSPORT_CLOSED));
		if (this.#listening !== undefined) return this.#listening;
		const { promise, resolve, reject } = Promise.withResolvers<http.Server>();
		const server = http.createServer((request, response) => {
			this.#serve(request, response).catch(() => response.destroy());
		});
		server.once("error", (error) => {
			this.#listening = undefined;
			reject(error);
		});
		// Loopback only: nothing off this machine reaches it. It doesn't keep the worker running.
		server.listen(0, "127.0.0.1", () => resolve(server)).unref();
		this.#listening = promise;
		return promise;
	}

	async #serve(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
		const token = /^\/mcp\/([a-f0-9]+)$/.exec(request.url ?? "")?.[1];
		const route = token === undefined ? undefined : this.#routes.get(token);
		const refuse = (status: number) => void response.writeHead(status, { connection: "close" }).end();
		if (route === undefined) return refuse(404);
		if (request.method !== "POST") return refuse(405);
		if (request.headers[TOKEN_HEADER] !== token) return refuse(403);
		const body = await readRequestBody(request);
		if (body === undefined) return refuse(413);
		let message: unknown;
		try {
			message = JSON.parse(body);
		} catch {
			return refuse(400);
		}
		const answer = Array.isArray(message)
			? // One response for the whole batch, so it waits for the batch's last tool result.
				(await Promise.all(message.map((each) => route.receive(each)))).filter((each) => each !== undefined)
			: await route.receive(message);
		if (answer === undefined || (Array.isArray(answer) && answer.length === 0)) {
			response.writeHead(202).end();
			return;
		}
		response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
	}
}

/** A tool call can carry a whole file. */
const MAX_BODY_BYTES = 32 * 1024 * 1024;

/** The body of `request`; `undefined` once it is over the limit, the rest left unread. */
async function readRequestBody(request: http.IncomingMessage): Promise<string | undefined> {
	const chunks: Buffer[] = [];
	let size = 0;
	// The socket stays open past an early end: the answer still goes out on it.
	for await (const chunk of request.iterator({ destroyOnReturn: false })) {
		// Without an encoding set, a request gives buffers.
		const bytes = chunk as Buffer;
		size += bytes.length;
		if (size > MAX_BODY_BYTES) return undefined;
		chunks.push(bytes);
	}
	return Buffer.concat(chunks).toString("utf8");
}

type ParkedEntry = ParkedCall & { respond(result: McpToolResult): void };

/** A JSON-RPC answer, or `undefined` for a notification, which gets none. */
type RpcAnswer = object | undefined;

/** The protocol version answered to a client that names none. */
const MCP_VERSION = "2025-11-25";

/** One agy process's way to Pi Roam's tools: a secret address, the tools served there and the calls parked there. */
export class ToolRoute {
	/** What agy's config needs to reach it. */
	readonly config: AgyBridgeConfig;
	/** The tools served now. */
	tools: readonly Tool[];
	/** Hears of each call as it parks. */
	onCall: (() => void) | undefined;
	readonly #parked = new Map<string, ParkedEntry>();
	readonly #onClose: () => void;
	#closed = false;

	constructor(config: AgyBridgeConfig, tools: readonly Tool[], onClose: () => void) {
		this.config = config;
		this.tools = tools;
		this.#onClose = onClose;
	}

	/** The calls waiting for a result, in the order they came. */
	get parked(): readonly ParkedCall[] {
		return [...this.#parked.values()];
	}

	/** Answers a parked call; false when none waits under this id. */
	answer(toolCallId: string, result: McpToolResult): boolean {
		const call = this.#parked.get(toolCallId);
		if (call === undefined) return false;
		this.#parked.delete(toolCallId);
		call.respond(result);
		return true;
	}

	/** Answers a parked call with an error the model reads. */
	refuse(toolCallId: string, why: string): boolean {
		return this.answer(toolCallId, { content: [{ type: "text", text: why }], isError: true });
	}

	/** Refuses every parked call. */
	refuseAll(why: string): void {
		for (const { toolCallId } of this.parked) this.refuse(toolCallId, why);
	}

	/** Takes the route away; what is parked is answered with an error. */
	close(): void {
		if (this.#closed) return;
		this.#closed = true;
		this.onCall = undefined;
		this.#onClose();
		this.refuseAll("The tool call was cancelled: the session closed.");
	}

	/** Answers one JSON-RPC message; a tools/call answers once Pi Roam has its result. */
	async receive(message: unknown): Promise<RpcAnswer> {
		if (typeof message !== "object" || message === null) return rpcError(null, -32600, "Invalid Request");
		const { id, method, params } = fieldsOf(message);
		if (id === undefined) return undefined;
		if (this.#closed) return rpcError(id, -32000, "session closed");
		return { jsonrpc: "2.0", id, result: await this.#resultOf(method, fieldsOf(params)) };
	}

	#resultOf(method: unknown, params: Readonly<Record<string, unknown>>): object | Promise<McpToolResult> {
		switch (method) {
			case "initialize": {
				const { protocolVersion } = params;
				return {
					protocolVersion: typeof protocolVersion === "string" ? protocolVersion : MCP_VERSION,
					capabilities: { tools: {} },
					serverInfo: { name: "pi-roam", version: "0.1.0" },
				};
			}
			case "tools/list":
				return {
					tools: this.tools.map(({ name, description, parameters }) => ({
						name,
						description,
						inputSchema: parameters,
					})),
				};
			case "tools/call":
				return this.#park(typeof params.name === "string" ? params.name : "", params.arguments);
			default:
				// `ping`, `server/discover` and whatever agy asks of a server that only has tools.
				return {};
		}
	}

	#park(name: string, args: unknown): Promise<McpToolResult> {
		const { promise, resolve } = Promise.withResolvers<McpToolResult>();
		const toolCallId = `pi_roam_${randomUUID()}`;
		// Parsed from JSON, so an object's fields are JSON too.
		this.#parked.set(toolCallId, { toolCallId, name, args: fieldsOf(args) as JsonObject, respond: resolve });
		this.onCall?.();
		return promise;
	}
}

function rpcError(id: unknown, code: number, message: string): object {
	return { jsonrpc: "2.0", id, error: { code, message } };
}
