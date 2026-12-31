// JSON-RPC over a program's pipes, one message per line: requests with their timeouts, notifications, and the requests
// the other side makes. It knows nothing of ACP or of the process; whoever owns the pipes feeds and closes it.

/** What a `JsonRpcSession` needs of its owner. */
export type JsonRpcHandlers = {
	/** Writes one line, without its line break. */
	readonly send: (line: string) => void;
	/** Answers a request of the other side; what it throws goes back as the error. */
	readonly onRequest: (method: string, params: unknown) => unknown;
	readonly onNotification: (method: string, params: unknown) => void;
	/** A line grew past `MAX_FRAME_LENGTH`: the session has closed, the program should go. */
	readonly onOverflow: () => void;
};

type PendingRequest = {
	readonly method: string;
	readonly timer: NodeJS.Timeout | undefined;
	resolve(result: unknown): void;
	reject(error: Error): void;
};

/** A message as it arrives. Nothing of it is trusted beyond being an object. */
type IncomingMessage = {
	readonly id?: unknown;
	readonly method?: unknown;
	readonly params?: unknown;
	readonly result?: unknown;
	readonly error?: unknown;
};

/** The longest line taken: a frame can carry a whole file, but one without an end must not fill the memory. */
export const MAX_FRAME_LENGTH = 32 * 1024 * 1024;

/** One JSON-RPC conversation over a pair of pipes. */
export class JsonRpcSession {
	readonly #handlers: JsonRpcHandlers;
	readonly #pending = new Map<number, PendingRequest>();
	#nextId = 1;
	/** Why it closed; `undefined` while it is open. */
	#closed: Error | undefined;
	/** The line under way, until its line break arrives. */
	#line = "";

	constructor(handlers: JsonRpcHandlers) {
		this.#handlers = handlers;
	}

	/** Takes the next piece of the other side's output. */
	feed(chunk: string): void {
		const pieces = chunk.split("\n");
		for (const [index, piece] of pieces.entries()) {
			if (this.#closed !== undefined) return;
			if (this.#line.length + piece.length > MAX_FRAME_LENGTH) {
				this.close(new Error(`ACP frame overflow: a line over ${MAX_FRAME_LENGTH} characters`));
				this.#handlers.onOverflow();
				return;
			}
			this.#line += piece;
			if (index === pieces.length - 1) return;
			const line = this.#line.trim();
			this.#line = "";
			const message = line === "" ? undefined : parseFrame(line);
			if (message !== undefined) this.#receive(message);
		}
	}

	/** Sends a request and answers its result, unchecked. Without `timeoutMs` it waits until the session closes. */
	request(method: string, params: unknown, timeoutMs?: number): Promise<unknown> {
		if (this.#closed !== undefined) return Promise.reject(this.#closed);
		const id = this.#nextId++;
		return new Promise((resolve, reject) => {
			const timer =
				timeoutMs === undefined
					? undefined
					: setTimeout(() => {
							this.#pending.delete(id);
							reject(new Error(`JSON-RPC request ${method} timed out after ${timeoutMs}ms`));
						}, timeoutMs);
			this.#pending.set(id, { method, timer, resolve, reject });
			this.#send({ id, method, params });
		});
	}

	/** Sends a notification: nothing answers it. */
	notify(method: string, params: unknown): void {
		this.#send({ method, params });
	}

	/** Ends the session: every request, under way or later, fails with `reason`, and nothing is sent or taken any more. */
	close(reason: Error): void {
		if (this.#closed !== undefined) return;
		this.#closed = reason;
		this.#line = "";
		for (const { timer, reject } of this.#pending.values()) {
			clearTimeout(timer);
			reject(reason);
		}
		this.#pending.clear();
	}

	#send(message: object): void {
		if (this.#closed === undefined) this.#handlers.send(JSON.stringify({ jsonrpc: "2.0", ...message }));
	}

	#receive({ id, method, params, result, error }: IncomingMessage): void {
		if (typeof method === "string") {
			if (id === undefined || id === null) this.#handlers.onNotification(method, params);
			else void this.#answer(id, method, params);
			return;
		}
		if (typeof id !== "number") return;
		const pending = this.#pending.get(id);
		if (pending === undefined) return;
		this.#pending.delete(id);
		clearTimeout(pending.timer);
		if (error) pending.reject(new Error(`${pending.method}: ${rpcErrorText(error)}`));
		else pending.resolve(result);
	}

	async #answer(id: unknown, method: string, params: unknown): Promise<void> {
		try {
			this.#send({ id, result: await this.#handlers.onRequest(method, params) });
		} catch (thrown) {
			const message = thrown instanceof Error ? thrown.message : String(thrown);
			this.#send({ id, error: { code: -32000, message } });
		}
	}
}

/** What a browser the program opens prints to the same pipe, alone on a line or glued before a message. */
const BROWSER_NOISE = "Opening in existing browser session.";

/** Reads one line as a message; `undefined` for a line that is none. */
function parseFrame(line: string): IncomingMessage | undefined {
	const noise = line.indexOf(BROWSER_NOISE);
	// A message may hold these words in a text, so the line is first read as it is.
	const candidates = noise < 0 ? [line] : [line, line.slice(noise + BROWSER_NOISE.length)];
	for (const candidate of candidates) {
		try {
			const message: unknown = JSON.parse(candidate);
			if (typeof message === "object" && message !== null) return message;
		} catch {
			// Not a message: programs print other lines too.
		}
	}
	return undefined;
}

function rpcErrorText(error: unknown): string {
	const { message, code } = (typeof error === "object" && error !== null ? error : {}) as Record<string, unknown>;
	return `${typeof message === "string" ? message : "unknown error"} (${String(code)})`;
}
