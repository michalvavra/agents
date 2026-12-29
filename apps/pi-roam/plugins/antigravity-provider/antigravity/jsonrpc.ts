import { isKnownNoiseLine, MAX_FRAME_BYTES, stripGluedNoise } from "./frame-guard.ts";

export interface JsonRpcErrorShape {
	code: number;
	message: string;
	data?: unknown;
}

export interface JsonRpcIncoming {
	id?: number | string | null;
	method?: string;
	params?: unknown;
	result?: unknown;
	error?: JsonRpcErrorShape;
}

export type SendFn = (frame: string) => void;

export interface JsonRpcSessionOptions {
	send: SendFn;
	onRequest?: (method: string, params: unknown) => Promise<unknown>;
	onNotification?: (method: string, params: unknown) => void;
	onParseError?: (line: string) => void;
	onOverflow?: (detail: string) => void;
	defaultTimeoutMs?: number;
}

interface Pending {
	resolve: (value: unknown) => void;
	reject: (err: Error) => void;
	timer?: ReturnType<typeof setTimeout>;
	method: string;
}

export class JsonRpcSession {
	#send: SendFn;
	#opts: JsonRpcSessionOptions;
	#pending = new Map<number, Pending>();
	#nextId = 1;
	#aborted = false;
	#overflowed = false;
	#lineBuf = "";
	parseErrors = 0;

	constructor(opts: JsonRpcSessionOptions) {
		this.#opts = opts;
		this.#send = opts.send;
	}

	feed(chunk: string): void {
		if (this.#overflowed) return;
		let start = 0;
		while (start < chunk.length) {
			const nl = chunk.indexOf("\n", start);
			if (nl === -1) {
				const tail = chunk.slice(start);
				if (this.#lineBuf.length + tail.length > MAX_FRAME_BYTES) {
					const detail = `${this.#lineBuf.length + tail.length} bytes buffered with no newline (cap ${MAX_FRAME_BYTES})`;
					this.#overflow(detail);
					return;
				}
				this.#lineBuf += tail;
				return;
			}
			const segment = chunk.slice(start, nl);
			start = nl + 1;
			if (this.#lineBuf.length + segment.length > MAX_FRAME_BYTES) {
				const detail = `${this.#lineBuf.length + segment.length} bytes in a single line (cap ${MAX_FRAME_BYTES})`;
				this.#overflow(detail);
				return;
			}
			const raw = this.#lineBuf ? this.#lineBuf + segment : segment;
			this.#lineBuf = "";
			this.#processLine(raw);
		}
	}

	#processLine(raw: string): void {
		const line = raw.trim();
		if (!line) return;
		if (isKnownNoiseLine(line)) return;
		let msg: JsonRpcIncoming;
		try {
			msg = JSON.parse(line) as JsonRpcIncoming;
		} catch {
			const repaired = stripGluedNoise(line);
			if (repaired) {
				try {
					msg = JSON.parse(repaired) as JsonRpcIncoming;
				} catch {
					this.parseErrors += 1;
					this.#opts.onParseError?.(line.slice(0, 200));
					return;
				}
			} else {
				this.parseErrors += 1;
				this.#opts.onParseError?.(line.slice(0, 200));
				return;
			}
		}
		this.#handleMessage(msg);
	}

	request<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T> {
		if (this.#aborted) return Promise.reject(new Error(`JSON-RPC session aborted before ${method}`));
		const id = this.#nextId++;
		const waitMs = timeoutMs ?? this.#opts.defaultTimeoutMs ?? 0;
		return new Promise<T>((resolve, reject) => {
			const pending: Pending = {
				resolve: (value) => resolve(value as T),
				reject,
				method,
			};
			if (waitMs > 0) {
				pending.timer = setTimeout(() => {
					if (!this.#pending.delete(id)) return;
					reject(new Error(`JSON-RPC request ${method} timed out after ${waitMs}ms`));
				}, waitMs);
			}
			this.#pending.set(id, pending);
			this.#send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
		});
	}

	notify(method: string, params?: unknown): void {
		if (this.#aborted) return;
		this.#send(JSON.stringify({ jsonrpc: "2.0", method, params }));
	}

	abortAll(reason: Error): void {
		if (this.#aborted) return;
		this.#aborted = true;
		for (const pending of this.#pending.values()) {
			if (pending.timer) clearTimeout(pending.timer);
			pending.reject(reason);
		}
		this.#pending.clear();
	}

	#overflow(detail: string): void {
		if (this.#overflowed) return;
		this.#overflowed = true;
		this.#lineBuf = "";
		this.#opts.onOverflow?.(detail);
		this.abortAll(new Error(`ACP frame overflow: ${detail}`));
	}

	#handleMessage(msg: JsonRpcIncoming): void {
		if (typeof msg.method === "string") {
			if (msg.id !== undefined && msg.id !== null) {
				void this.#dispatchRequest(msg.id, msg.method, msg.params);
				return;
			}
			this.#opts.onNotification?.(msg.method, msg.params);
			return;
		}
		if (typeof msg.id === "number") {
			const pending = this.#pending.get(msg.id);
			if (!pending) return;
			this.#pending.delete(msg.id);
			if (pending.timer) clearTimeout(pending.timer);
			if (msg.error) {
				pending.reject(new Error(`${pending.method}: ${msg.error.message} (${msg.error.code})`));
				return;
			}
			pending.resolve(msg.result);
		}
	}

	async #dispatchRequest(id: number | string, method: string, params: unknown): Promise<void> {
		if (!this.#opts.onRequest) {
			this.#send(
				JSON.stringify({
					jsonrpc: "2.0",
					id,
					error: { code: -32601, message: `Method not supported: ${method}` },
				}),
			);
			return;
		}
		try {
			const result = await this.#opts.onRequest(method, params);
			if (!this.#aborted) this.#send(JSON.stringify({ jsonrpc: "2.0", id, result }));
		} catch (err) {
			if (!this.#aborted) {
				const message = err instanceof Error ? err.message : String(err);
				this.#send(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } }));
			}
		}
	}
}
