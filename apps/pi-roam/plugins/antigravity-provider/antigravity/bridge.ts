// The MCP tool bridge for agent sessions: a loopback Streamable-HTTP MCP server exposing Pi Roam's current tools to the agent
// (passed in session/new's mcpServers), one route token per conversation. A tools/call parks: its HTTP response stays
// open while the stream ends with a toolCall block, and the next stream call answers it with Pi Roam's tool result.

import crypto from "node:crypto";
import http from "node:http";
import type { Tool } from "@earendil-works/pi-roam/v1/worker";
import type { AgyBridge, AgyHome } from "./agy-home.ts";
import type { AcpClient, AcpConfigOption, AcpPromptResult } from "./client.ts";
import type { MappedUpdate } from "./events.ts";
import { TurnUsage } from "./turn-usage.ts";

/** One content item of an MCP tools/call result. */
export type McpContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** The answer of one MCP tools/call. */
export type McpToolResult = { content: McpContent[]; isError?: boolean };

/** A parked tools/call, waiting for Pi Roam's tool result. */
export type PendingCall = {
	/** The toolCall id Pi Roam sees: the toolResult's toolCallId comes back as this. */
	readonly toolCallId: string;
	readonly name: string;
	readonly args: Record<string, unknown>;
	/** Answers the parked HTTP request. */
	respond(result: McpToolResult): void;
};

/** One conversation's live the agent session and bridge state. */
export type AgentSession = {
	readonly sessionId: string;
	readonly token: string;
	client: AcpClient;
	acpSessionId: string;
	/** The tools the last stream call declared; tools/list serves these. */
	tools: Tool[];
	/** Parked tools/call requests by toolCall id. */
	readonly pending: Map<string, PendingCall>;
	/** Whether the full transcript went to the agent already (later turns send only the new user message). */
	started: boolean;
	closed: boolean;
	/** The private folder agy runs in. */
	readonly home: AgyHome;
	/** The tools and system prompt the session was opened with or last told. */
	toolsKey: string;
	systemPrompt?: string;
	readonly usage: TurnUsage;
	ttl?: NodeJS.Timeout;
	/** The in-flight the agent prompt, kept across parked stream calls. */
	turn?: { promise: Promise<AcpPromptResult>; done: boolean };
	/** Whether a native tool was refused in the prompt under way (the model needs telling to use the MCP tools). */
	refusedNative?: boolean;
	/** The session's config options as last read from the agent (re-read after a model change). */
	configOptions?: AcpConfigOption[];
	/** The model and effort options applied to the session (a change on a live session reapplies them). */
	appliedOptions?: string;
	/** How many transcript messages the live session was last sent, and the last one's timestamp (a shorter or changed
	 * transcript means a rewind or compaction, and a foreign assistant message after it means another model answered in
	 * between: the session is reopened with the full transcript). */
	messageCount?: number;
	lastTimestamp?: number;
	/** The active stream call's listeners. */
	onUpdate?: (update: MappedUpdate) => void;
	onToolCall?: () => void;
	onTurnEnd?: () => void;
};

const sessions = new Map<string, AgentSession>();
const routes = new Map<string, AgentSession>();
let listening: Promise<number> | undefined;
// A tool call can carry a whole file.
const MAX_BODY_BYTES = 32 * 1024 * 1024;

/** Starts the loopback MCP server once per worker; answers its port. */
export function ensureMcpServer(): Promise<number> {
	if (listening !== undefined) return listening;
	listening = new Promise<number>((resolve, reject) => {
		const httpServer = http.createServer((req, res) => {
			try {
				handleRequest(req, res);
			} catch {
				if (!res.headersSent) res.writeHead(500);
				res.end();
			}
		});
		httpServer.on("error", (error) => reject(error));
		httpServer.listen(0, "127.0.0.1", () => {
			httpServer.unref();
			const address = httpServer.address();
			if (address === null || typeof address === "string") {
				reject(new Error("MCP bridge server has no port"));
				return;
			}
			resolve(address.port);
		});
	});
	return listening;
}

/** Pi Roam's MCP server for the session with `token`, as agy's config names it. */
export function bridgeOf(token: string, port: number, tools: readonly Tool[]): AgyBridge {
	return {
		url: `http://127.0.0.1:${port}/mcp/${token}`,
		headers: { "x-pi-roam-token": token },
		tools: tools.map((tool) => tool.name),
	};
}

/** What tells one set of tools from another. */
export function toolsKey(tools: readonly Tool[]): string {
	return JSON.stringify(tools.map(({ name, description, parameters }) => [name, description, parameters]));
}

/** A new secret route token. */
export function newToken(): string {
	return crypto.randomBytes(16).toString("hex");
}

/** A new session record for `sessionId`, registered on the MCP server's routes. */
export function newSessionRecord(
	sessionId: string,
	token: string,
	client: AcpClient,
	home: AgyHome,
	tools: readonly Tool[],
): AgentSession {
	const session: AgentSession = {
		sessionId,
		token,
		client,
		acpSessionId: "",
		tools: [...tools],
		toolsKey: toolsKey(tools),
		usage: new TurnUsage(),
		pending: new Map(),
		started: false,
		closed: false,
		home,
	};
	sessions.set(sessionId, session);
	routes.set(session.token, session);
	return session;
}

export function getSession(sessionId: string): AgentSession | undefined {
	const session = sessions.get(sessionId);
	return session?.closed === true ? undefined : session;
}

/** Forgets `session`, answering its parked calls with an error. Does not close the the agent client. */
export function dropSession(session: AgentSession): void {
	if (session.closed) return;
	session.closed = true;
	if (session.ttl !== undefined) clearTimeout(session.ttl);
	sessions.delete(session.sessionId);
	routes.delete(session.token);
	for (const call of session.pending.values()) {
		call.respond({
			content: [{ type: "text", text: "The tool call was cancelled: the session closed." }],
			isError: true,
		});
	}
	session.pending.clear();
}

/** The ids of the live sessions. */
export function sessionIds(): string[] {
	return [...sessions.keys()];
}

/** Answers a parked call with Pi Roam's tool result. */
export function resolveCall(session: AgentSession, toolCallId: string, result: McpToolResult): boolean {
	const call = session.pending.get(toolCallId);
	if (call === undefined) return false;
	session.pending.delete(toolCallId);
	call.respond(result);
	return true;
}

/** Answers a parked call with an error. */
export function rejectCall(session: AgentSession, toolCallId: string, message: string): boolean {
	return resolveCall(session, toolCallId, { content: [{ type: "text", text: message }], isError: true });
}

function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
	const url = req.url ?? "";
	const match = /^\/mcp\/([a-f0-9]+)$/.exec(url);
	const session = match === null ? undefined : routes.get(match[1] ?? "");
	if (session === undefined) {
		res.writeHead(404).end();
		return;
	}
	if (req.method !== "POST") {
		res.writeHead(405).end();
		return;
	}
	if (req.headers["x-pi-roam-token"] !== session.token) {
		res.writeHead(403).end();
		return;
	}
	let body = "";
	let tooBig = false;
	req.setEncoding("utf8");
	req.on("data", (chunk: string) => {
		body += chunk;
		if (body.length > MAX_BODY_BYTES) {
			tooBig = true;
			req.destroy();
		}
	});
	req.on("end", () => {
		if (tooBig) {
			if (!res.headersSent) res.writeHead(413);
			res.end();
			return;
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(body);
		} catch {
			res.writeHead(400).end();
			return;
		}
		const messages = Array.isArray(parsed) ? parsed : [parsed];
		for (const message of messages) handleMessage(message, session, res);
	});
}

function sendResult(res: http.ServerResponse, id: unknown, result: unknown): void {
	if (res.writableEnded) return;
	res.writeHead(200, { "content-type": "application/json" });
	res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
}

function sendError(res: http.ServerResponse, id: unknown, code: number, message: string): void {
	if (res.writableEnded) return;
	res.writeHead(200, { "content-type": "application/json" });
	res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }));
}

function handleMessage(raw: unknown, session: AgentSession, res: http.ServerResponse): void {
	if (typeof raw !== "object" || raw === null) {
		res.writeHead(400).end();
		return;
	}
	const msg = raw as { id?: unknown; method?: unknown; params?: unknown };
	const id = msg.id;
	const method = typeof msg.method === "string" ? msg.method : "";
	const params = (typeof msg.params === "object" && msg.params !== null ? msg.params : {}) as Record<string, unknown>;
	if (id === undefined) {
		// A notification: initialized, roots/list_changed, cancelled, ...
		if (!res.writableEnded) res.writeHead(202).end();
		return;
	}
	if (session.closed) {
		sendError(res, id, -32000, "session closed");
		return;
	}
	switch (method) {
		case "initialize":
			sendResult(res, id, {
				protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-11-25",
				capabilities: { tools: {} },
				serverInfo: { name: "pi-roam", version: "0.1.0" },
			});
			return;
		case "server/discover":
			sendResult(res, id, {});
			return;
		case "ping":
			sendResult(res, id, {});
			return;
		case "tools/list":
			sendResult(res, id, {
				tools: session.tools.map((tool) => ({
					name: tool.name,
					description: tool.description,
					inputSchema: tool.parameters,
				})),
			});
			return;
		case "tools/call": {
			const name = typeof params.name === "string" ? params.name : "";
			const args = (
				typeof params.arguments === "object" && params.arguments !== null ? params.arguments : {}
			) as Record<string, unknown>;
			const toolCallId = `pi_roam_${crypto.randomUUID()}`;
			const call: PendingCall = {
				toolCallId,
				name,
				args,
				respond: (result) => sendResult(res, id, result),
			};
			session.pending.set(toolCallId, call);
			session.onToolCall?.();
			return;
		}
		default:
			sendResult(res, id, {});
	}
}
