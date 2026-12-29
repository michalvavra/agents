// Every agy process of one worker, and the bridge that serves them Pi Roam's tools. The worker facet opens and closes
// it, so an apply or the worker's end leaves no process, server or folder behind.

import type { Tool } from "@earendil-works/pi-roam/v1/worker";
import { AgyConversation } from "./agy-conversation.ts";
import { type AgyModelRequest, AgySession } from "./agy-session.ts";
import { TRANSPORT_CLOSED } from "./own.ts";
import { ToolBridge } from "./tool-bridge.ts";

/** The transport's waits. */
export type AgyTimings = {
	/** How long an idle conversation, or one waiting for a tool's result, keeps its process. */
	readonly parkedTimeoutMs: number;
	/** How long tool calls that come together are collected into one answer. */
	readonly parallelWindowMs: number;
	/** The pause before a new process after agy failed to load its models. */
	readonly startupPauseMs: number;
};

const AGY_TIMINGS: AgyTimings = { parkedTimeoutMs: 10 * 60 * 1000, parallelWindowMs: 50, startupPauseMs: 2_000 };

/** A conversation to open: Pi Roam's id of it, its tools and its model. */
export type AgyConversationRequest = AgyModelRequest & {
	readonly sessionId: string;
	readonly tools: readonly Tool[];
};

/** The agy processes of one worker. */
export class AgySessions {
	readonly timings: AgyTimings;
	readonly #bridge = new ToolBridge();
	/** Every process not gone yet, the closing ones too: whoever closes waits for those as well. */
	readonly #running = new Set<AgySession>();
	#closed = false;

	/** `timings` replaces the usual waits, for a test. */
	constructor(timings: Partial<AgyTimings> = {}) {
		this.timings = { ...AGY_TIMINGS, ...timings };
	}

	/** The live session of conversation `sessionId`; none once its process failed or is closing. */
	findConversation(sessionId: string): AgyConversation | undefined {
		return this.#conversationsOf(sessionId).find(({ usable }) => usable);
	}

	/** Starts a new process for a conversation, once whatever is left of its last one is gone. */
	async openConversation(request: AgyConversationRequest): Promise<AgyConversation> {
		const { sessionId, tools, options } = request;
		await this.closeConversation(sessionId);
		const route = await this.#bridge.openRoute(tools);
		try {
			options.signal?.throwIfAborted();
			return await this.#start(new AgyConversation(sessionId, request, route), request);
		} catch (error) {
			route.close();
			throw error;
		}
	}

	/** Starts a process for a single prompt, without tools. */
	async openOneShot(request: AgyModelRequest): Promise<AgySession> {
		request.options.signal?.throwIfAborted();
		return this.#start(new AgySession(request), request);
	}

	/** Keeps a conversation's process for its next stream call, for as long as `parkedTimeoutMs`. */
	keepWaiting(conversation: AgyConversation): void {
		conversation.startWaiting(this.timings.parkedTimeoutMs, () => void this.closeSession(conversation));
	}

	/** Closes one session and answers once it is gone. Never rejects. */
	async closeSession(session: AgySession): Promise<void> {
		await session.close();
		this.#running.delete(session);
	}

	/** Closes a session that is done, letting agy close it first. Never rejects. */
	async finishSession(session: AgySession): Promise<void> {
		await session.finish();
		this.#running.delete(session);
	}

	/** Closes what conversation `sessionId` has, and waits for what is closing already. Never rejects. */
	async closeConversation(sessionId: string): Promise<void> {
		await Promise.all(this.#conversationsOf(sessionId).map((each) => this.closeSession(each)));
	}

	/** Closes every session; new ones may be opened. Never rejects. */
	async closeAll(): Promise<void> {
		await Promise.all([...this.#running].map((each) => this.closeSession(each)));
	}

	/** Closes every session and the bridge, for good. */
	async close(): Promise<void> {
		this.#closed = true;
		await this.closeAll();
		await this.#bridge.close();
	}

	#conversationsOf(sessionId: string): AgyConversation[] {
		return [...this.#running].filter(
			(each): each is AgyConversation => each instanceof AgyConversation && each.sessionId === sessionId,
		);
	}

	/** Takes `session` in and starts it. One that fails, or is aborted meanwhile, is gone before this rejects. */
	async #start<S extends AgySession>(session: S, request: AgyModelRequest): Promise<S> {
		const { signal } = request.options;
		this.#running.add(session);
		const stop = () => void this.closeSession(session);
		signal?.addEventListener("abort", stop, { once: true });
		try {
			if (this.#closed) throw new Error(TRANSPORT_CLOSED);
			await session.start(request);
			signal?.throwIfAborted();
			return session;
		} catch (error) {
			await this.closeSession(session);
			throw error;
		} finally {
			signal?.removeEventListener("abort", stop);
		}
	}
}
