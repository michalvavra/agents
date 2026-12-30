// The Claude Code processes of a session's worker. A process that answered may answer the conversation's next message,
// which saves its start and the replay: at most two wait so, for at most five minutes. It takes only the exact
// continuation of what it saw; a branch, an edit, another setting, an error or a tool call starts a new one, which
// replays Pi's history. One pool per worker, closed with every process it started.

import { reportError } from "@earendil-works/pi-roam/v1";
import { CLAUDE_INSTALL_HINT, CLAUDE_LOGIN_HINT, checkClaudeCli, configuredClaudeCommand } from "./claude-cli.ts";
import { type ClaudeEnvironment, claudeCommandEnvironment, claudeEnvValue } from "./claude-environment.ts";
import {
	type ClaudeLaunchPlan,
	ClaudeProcess,
	type ClaudeTurnInput,
	type ClaudeTurnOutput,
	PROCESS_CLOSED_ERROR,
	planClaudeLaunch,
} from "./claude-process.ts";
import { CLAUDE_POWERSHELL_ENV } from "./own.ts";

const MAX_WARM_PROCESSES = 2;

/** How long a login that was there is taken as still there: every tool call starts a process, and a check takes one. */
const LOGIN_CHECK_MS = 60_000;

/** A process given to one turn. */
type TakenProcess = {
	readonly process: ClaudeProcess;
	/** It holds the conversation but for the last message. */
	readonly continuation: boolean;
	/** The session it may stay warm for. */
	readonly warmFor: string | undefined;
};

/** A worker's Claude Code processes; see the file's head. */
export class ClaudeProcessPool {
	readonly #inertMcpPath: string;
	/** The process of each session that may stay warm, busy or not. */
	readonly #sessions = new Map<string, ClaudeProcess>();
	/** Every process not closed yet. */
	readonly #open = new Set<ClaudeProcess>();
	/** The commands found logged in, by what selects them, and until when that counts. */
	readonly #loggedIn = new Map<string, { readonly command: string; readonly until: number }>();
	/** One change of the sessions' processes at a time. */
	#queue: Promise<unknown> = Promise.resolve();
	/** Aborted once the pool closes, with the error of the turns that end or can't start then. */
	readonly #closed = new AbortController();

	/** A pool whose processes list Pi's tools with the script at `inertMcpPath` (`inert-mcp.mjs`). */
	constructor(inertMcpPath: string) {
		this.#inertMcpPath = inertMcpPath;
	}

	/** How many processes are kept for their sessions' next message. */
	get warmCount(): number {
		return this.#sessions.size;
	}

	/** Answers `input`, in its session's warm process when that can continue. */
	async run(input: ClaudeTurnInput): Promise<ClaudeTurnOutput> {
		input.signal?.throwIfAborted();
		const plan = planClaudeLaunch(input);
		const taken = await this.#exclusive(() => this.#take(input, plan));
		const { process, continuation, warmFor } = taken;
		try {
			const output = await process.run(input, continuation);
			if (warmFor !== undefined && process.canStayWarm && this.#sessions.get(warmFor) === process) {
				process.keepWarm(() => this.#discardLater(process));
			} else {
				await this.#discard(process);
			}
			return output;
		} catch (error) {
			await this.#discard(process);
			// A warm process may hold something stale. Nothing was shown or charged yet, so a new one tries once.
			if (continuation && !process.startedOutput && !input.signal?.aborted) return this.run(input);
			throw error;
		}
	}

	/** Ends the process kept for `sessionId`, or, without one, those kept for every session. */
	async closeSessions(sessionId?: string): Promise<void> {
		await this.#exclusive(async () => {
			const kept = [...this.#sessions].filter(([session]) => sessionId === undefined || session === sessionId);
			await Promise.all(kept.map(([, process]) => this.#discard(process)));
		});
	}

	/** Ends every process, a turn's too, and a login check under way: those turns fail in words Pi retries. None starts later. */
	async close(): Promise<void> {
		this.#closed.abort(new Error(PROCESS_CLOSED_ERROR));
		await this.#exclusive(async () => {
			await Promise.all([...this.#open].map((process) => this.#discard(process)));
		});
	}

	/** Runs `change` after the changes asked for before it. */
	#exclusive<T>(change: () => Promise<T>): Promise<T> {
		const result = this.#queue.then(change);
		// The next change waits for this one, whatever became of it: its own caller hears that.
		this.#queue = result.catch(() => {});
		return result;
	}

	/** The process for `input`: its session's, when that can continue, else a new one. */
	async #take(input: ClaudeTurnInput, plan: ClaudeLaunchPlan): Promise<TakenProcess> {
		// Each step after a wait looks at it again: a turn nobody waits for, or a closed pool, starts nothing.
		const stopped = AbortSignal.any([...(input.signal ? [input.signal] : []), this.#closed.signal]);
		stopped.throwIfAborted();
		const { sessionId } = input;
		const own = sessionId === undefined ? undefined : this.#sessions.get(sessionId);
		if (own !== undefined && !own.busy) {
			if (own.canContinue(input, plan)) {
				own.take();
				return { process: own, continuation: true, warmFor: sessionId };
			}
			await this.#discard(own);
			stopped.throwIfAborted();
		}
		// First: without a login, no warm process has to make room.
		const command = await this.#loggedInCommand({ ...process.env, ...input.env }, stopped);
		// Beside a busy process of its session, a request gets one that ends with it: two can't share a conversation.
		const mayStay = sessionId !== undefined && !this.#sessions.has(sessionId) && (await this.#makeRoom());
		const started = await ClaudeProcess.start(command, plan, input, this.#inertMcpPath, stopped);
		this.#open.add(started);
		if (mayStay) this.#sessions.set(sessionId, started);
		return { process: started, continuation: false, warmFor: mayStay ? sessionId : undefined };
	}

	/** Ends the processes idle the longest until one more may stay; whether it may. */
	async #makeRoom(): Promise<boolean> {
		const idle = [...this.#sessions.values()]
			.filter(({ busy }) => !busy)
			.sort((left, right) => left.lastUsedAt - right.lastUsedAt);
		for (const process of idle) {
			if (this.#sessions.size < MAX_WARM_PROCESSES) break;
			await this.#discard(process);
		}
		return this.#sessions.size < MAX_WARM_PROCESSES;
	}

	/** The command `env` selects, logged in. Throws what to do when it isn't, and the reason of `stopped`. */
	async #loggedInCommand(env: ClaudeEnvironment, stopped: AbortSignal): Promise<string> {
		const selected = claudeCommandEnvironment(env);
		const key = JSON.stringify([
			configuredClaudeCommand(selected),
			claudeEnvValue(selected, "PATH"),
			claudeEnvValue(selected, "HOME") ?? claudeEnvValue(selected, "USERPROFILE"),
			selected.CLAUDE_CONFIG_DIR,
			claudeEnvValue(selected, CLAUDE_POWERSHELL_ENV),
		]);
		const known = this.#loggedIn.get(key);
		if (known !== undefined && known.until > Date.now()) return known.command;
		this.#loggedIn.delete(key);
		const check = await checkClaudeCli(selected, stopped);
		stopped.throwIfAborted();
		switch (check.kind) {
			case "missing":
				throw new Error(CLAUDE_INSTALL_HINT);
			case "unreadable":
				throw new Error(check.detail);
			case "signedOut":
				throw new Error(CLAUDE_LOGIN_HINT);
			case "signedIn":
				this.#loggedIn.set(key, { command: check.command, until: Date.now() + LOGIN_CHECK_MS });
				return check.command;
		}
	}

	/** Ends `process` and forgets it. A leftover file is reported: the turn it belonged to has its own answer. */
	async #discard(process: ClaudeProcess): Promise<void> {
		for (const [sessionId, kept] of this.#sessions) if (kept === process) this.#sessions.delete(sessionId);
		try {
			await process.close();
		} catch (error) {
			reportError("claude-code-provider: a Claude Code process was not cleaned up", error);
		} finally {
			this.#open.delete(process);
		}
	}

	/** Ends `process` at the end of its age, unless a turn took it meanwhile. */
	#discardLater(process: ClaudeProcess): void {
		// Never rejects: `#discard` reports its failures.
		void this.#exclusive(async () => {
			if (!process.busy) await this.#discard(process);
		});
	}
}
