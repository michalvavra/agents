// The lines a Claude Code process prints, as events to wait for one at a time: with a timeout and a cancellation for
// each wait, which reading the stream directly doesn't have.

import { once } from "node:events";
import { createInterface } from "node:readline";
import { redactedStart } from "../../shared/secret-redaction.ts";
import type { NativeOutputEvent } from "./native-protocol.ts";

/** How much of a line that is no event an error quotes. */
const QUOTED_LINE_CHARS = 300;

/** One process's events, in order, until its output ends. */
export class NativeEventQueue {
	/** Settles once the output ended; never rejects. */
	readonly ended: Promise<void>;
	readonly #events: NativeOutputEvent[] = [];
	readonly #changed = new EventTarget();
	#state: { readonly kind: "open" } | { readonly kind: "ended"; readonly error?: Error } = { kind: "open" };

	/** Reads `output` from now on. */
	constructor(output: NodeJS.ReadableStream) {
		this.ended = this.#read(output);
	}

	async #read(output: NodeJS.ReadableStream): Promise<void> {
		let error: Error | undefined;
		try {
			for await (const line of createInterface({ input: output, crlfDelay: Number.POSITIVE_INFINITY })) {
				if (line.trim() === "") continue;
				this.#events.push(parseNativeEvent(line));
				this.#changed.dispatchEvent(new Event("change"));
			}
		} catch (thrown) {
			error = thrown instanceof Error ? thrown : new Error(String(thrown));
		}
		this.#state = { kind: "ended", ...(error ? { error } : {}) };
		this.#changed.dispatchEvent(new Event("change"));
	}

	/**
	 * The next event; `undefined` once the output ended. Rejects when the output can't be read, none comes within
	 * `timeoutMs`, or `signal` ends the wait (with its reason).
	 */
	async next(signal: AbortSignal | undefined, timeoutMs: number): Promise<NativeOutputEvent | undefined> {
		if (this.#events.length === 0 && this.#state.kind === "open") await this.#change(signal, timeoutMs);
		const event = this.#events.shift();
		if (event !== undefined || this.#state.kind === "open") return event;
		if (this.#state.error !== undefined) throw this.#state.error;
		return undefined;
	}

	async #change(signal: AbortSignal | undefined, timeoutMs: number): Promise<void> {
		signal?.throwIfAborted();
		const wait = new AbortController();
		const abort = () => wait.abort();
		const timer = setTimeout(abort, timeoutMs);
		signal?.addEventListener("abort", abort, { once: true });
		try {
			await once(this.#changed, "change", { signal: wait.signal });
		} catch {
			signal?.throwIfAborted();
			throw new Error("Claude Code stream timed out");
		} finally {
			clearTimeout(timer);
			signal?.removeEventListener("abort", abort);
		}
	}
}

/** The event `line` is. Throws, quoting its start, for anything but JSON. */
function parseNativeEvent(line: string): NativeOutputEvent {
	try {
		// The official CLI's documented output format.
		return JSON.parse(line) as NativeOutputEvent;
	} catch {
		// Without the parser's error as its cause: that one quotes the line too, as it is.
		throw new Error(`Invalid Claude Code stream-json output: ${redactedStart(line, QUOTED_LINE_CHARS)}`);
	}
}
