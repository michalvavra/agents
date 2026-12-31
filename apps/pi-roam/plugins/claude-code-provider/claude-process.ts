// One Claude Code process answering turns over stream-json: how it is started, one turn through it, and whether it can
// take the conversation's next one. Its files, relay and process tree go with it (`close`). The lines it prints are
// events to wait for one at a time, with a timeout and a cancellation for each wait, which reading the stream directly
// doesn't have.

import type { ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { killCliProcessTree, spawnCliProcess } from "../../shared/cli-process.ts";
import { appendForRedaction, redactedEnd, redactedStart } from "../../shared/secret-redaction.ts";
import { type ClaudeRateLimit, usageCreditsAllowed } from "./claude-billing.ts";
import { claudePowerShell, configuredClaudeCommand } from "./claude-cli.ts";
import { type ClaudeEnvironment, claudeTurnEnvironment } from "./claude-environment.ts";
import type { ClaudeToolManifest } from "./claude-tools.ts";
import type { SentSystemMessages } from "./conversation-replay.ts";
import type {
	AnthropicStreamEvent,
	NativeFrame,
	NativeMessage,
	NativeOutputEvent,
	NativeResult,
	NativeUsage,
} from "./native-protocol.ts";
import { type RewrittenRequest, rewriteTurnRequest, type TurnRequestHistory } from "./request-rewrite.ts";
import { type FinishedTurn, type RelayedAnswer, turnOutcomeOf } from "./turn-outcome.ts";
import { ClaudeTurnRelay, type RelayTurn } from "./turn-relay.ts";

/** One request of Pi's. */
export type ClaudeTurnInput = TurnRequestHistory & {
	/** The route Claude Code takes with `--model`. */
	readonly model: string;
	/** The working directory the model is told, and Pi's tools work in; this process's by default. */
	readonly cwd?: string;
	readonly systemPrompt: string;
	readonly manifest: readonly ClaudeToolManifest[];
	/** Fields of the request Claude Code has no option for: its tools and thinking. */
	readonly extraBody: Readonly<Record<string, unknown>>;
	readonly signal?: AbortSignal;
	/** How long Claude Code may be silent. */
	readonly timeoutMs?: number;
	/** Laid over this process's environment. */
	readonly env?: ClaudeEnvironment;
	/** Instead of Anthropic's API; a test's on loopback. */
	readonly upstreamUrl?: string;
	/** Anthropic betas the request needs. */
	readonly betas?: readonly string[];
	readonly onEvent?: (event: AnthropicStreamEvent) => void;
	/** The Pi session whose next message may continue in the same process; none: the process ends with the turn. */
	readonly sessionId?: string;
};

/** An answered turn. */
export type ClaudeTurnOutput = {
	readonly message: NativeMessage;
	readonly usage: NativeUsage;
	/** Stored in the answer's `claude-code.turn-relay` diagnostic. */
	readonly relay: {
		readonly upstreamRequests: number;
		readonly blockedRequests: number;
		readonly requestId?: string;
	};
	/** Stored with the answer: the next request repeats them. None when no request came through the relay. */
	readonly systemMessages?: SentSystemMessages;
	/** The effort the answer was given at. */
	readonly effort?: string;
	/** The plan's limits as this turn left them. */
	readonly rateLimit?: ClaudeRateLimit;
};

/** How a turn's process is started. */
export type ClaudeLaunchPlan = {
	readonly env: Record<string, string>;
	readonly timeoutMs: number;
	readonly upstreamUrl: string;
	readonly cwd: string;
	/** Alike for turns one process can answer. */
	readonly fingerprint: string;
};

/** How long Claude Code may be silent within a turn. */
const DEFAULT_TIMEOUT_MS = 180_000;

const ANTHROPIC_URL = "https://api.anthropic.com";

/** How `input`'s process starts. Throws for an environment that overrides Claude Code's login. */
export function planClaudeLaunch(input: ClaudeTurnInput): ClaudeLaunchPlan {
	const { extraBody, manifest, model, systemPrompt, timeoutMs = DEFAULT_TIMEOUT_MS } = input;
	const env = claudeTurnEnvironment(input.env, extraBody.max_tokens);
	const upstreamUrl = input.upstreamUrl ?? ANTHROPIC_URL;
	const cwd = resolve(input.cwd ?? process.cwd());
	const command = configuredClaudeCommand(env);
	const plan = { env, timeoutMs, upstreamUrl, cwd };
	return { ...plan, fingerprint: digestOf({ ...plan, command, extraBody, manifest, model, systemPrompt }) };
}

/** How long a process lives, warm or not: its account, settings and prompt cache go stale. */
const PROCESS_MAX_AGE_MS = 5 * 60 * 1000;

/**
 * The error of a turn whose process was closed under it, as by an apply of the plugin. The person didn't stop it, so Pi
 * must try again: "connection closed" is what its retry logic knows.
 */
export const PROCESS_CLOSED_ERROR = "Claude Code connection closed: its process was ended before it answered";

/** A running Claude Code process; see the file's head. */
export class ClaudeProcess {
	/** A turn is under way, or was just given. */
	busy = true;
	/** When the last turn ended. */
	lastUsedAt = Date.now();
	readonly fingerprint: string;
	readonly #createdAt = Date.now();
	readonly #timeoutMs: number;
	readonly #folder: string;
	readonly #relay: ClaudeTurnRelay;
	readonly #child: ChildProcess;
	readonly #events: NativeEventQueue;
	readonly #exit: Promise<ProcessExit>;
	/** The history the process holds; none before its first turn, or after one it can't continue. */
	#history: string | undefined;
	#turn: RelayTurn | undefined;
	#delivered = false;
	#stderr = "";
	#expiry: NodeJS.Timeout | undefined;
	#closing: Promise<void> | undefined;

	private constructor(plan: ClaudeLaunchPlan, folder: string, relay: ClaudeTurnRelay, child: ChildProcess) {
		this.fingerprint = plan.fingerprint;
		this.#timeoutMs = plan.timeoutMs;
		this.#folder = folder;
		this.#relay = relay;
		this.#child = child;
		this.#exit = exitOf(child);
		// `start` pipes all three streams.
		this.#events = new NativeEventQueue(child.stdout!);
		child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
			this.#stderr = appendForRedaction(this.#stderr, chunk);
		});
		// A process that ended closes its input; its exit says why.
		child.stdin?.on("error", () => {});
		// What it started ends with it, and can't hold its output open, which `close` waits for.
		child.once("exit", () => killCliProcessTree(child, { afterExit: true }));
	}

	/**
	 * Starts `command` by `plan` for `input`, its tools listed by the script at `inertMcpPath`. Once `stopped` aborts
	 * before that, nothing is started: it rejects with the signal's reason.
	 */
	static async start(
		command: string,
		plan: ClaudeLaunchPlan,
		input: ClaudeTurnInput,
		inertMcpPath: string,
		stopped: AbortSignal,
	): Promise<ClaudeProcess> {
		const folder = await mkdtemp(join(tmpdir(), "pi-claude-code-"));
		let relay: ClaudeTurnRelay | undefined;
		try {
			const tools = join(folder, "tools.json");
			const settings = join(folder, "settings.json");
			const system = join(folder, "system.md");
			const settingsValue = { env: { CLAUDE_CODE_EXTRA_BODY: JSON.stringify(input.extraBody) } };
			await Promise.all([
				writeFile(tools, JSON.stringify(input.manifest)),
				writeFile(settings, JSON.stringify(settingsValue)),
				writeFile(system, input.systemPrompt),
			]);
			relay = new ClaudeTurnRelay(plan.upstreamUrl);
			const address = await relay.start();
			// A standalone Pi is compiled with Bun, so `process.execPath` is Pi itself: BUN_BE_BUN makes it run the script
			// as Bun would. Node ignores it.
			const pi = { command: process.execPath, args: [inertMcpPath, tools], env: { BUN_BE_BUN: "1" } };
			const args = launchArguments(input.model, { system, settings }, { mcpServers: { pi } });
			stopped.throwIfAborted();
			const child = spawnCliProcess(command, args, {
				// Claude Code tells the model this folder, so it is Pi's, not the one with the files above.
				cwd: plan.cwd,
				env: { ...plan.env, ANTHROPIC_BASE_URL: address },
				powershellExecutable: claudePowerShell(plan.env),
				stdio: ["pipe", "pipe", "pipe"],
			});
			return new ClaudeProcess(plan, folder, relay, child);
		} catch (error) {
			await relay?.close();
			await rm(folder, { recursive: true, force: true });
			throw error;
		}
	}

	/** Whether the current turn showed or cost anything: then it must not be sent again. */
	get startedOutput(): boolean {
		return this.#delivered || this.#turn?.used === true;
	}

	/** Whether the process is past its age. */
	get expired(): boolean {
		return Date.now() - this.#createdAt >= PROCESS_MAX_AGE_MS;
	}

	/** Whether the process can answer `input`, planned as `plan`, by its last frame alone. */
	canContinue(input: ClaudeTurnInput, plan: ClaudeLaunchPlan): boolean {
		const { exitCode, signalCode, stdin } = this.#child;
		const alive = this.#closing === undefined && exitCode === null && signalCode === null && stdin?.writable;
		if (!alive || this.expired || this.fingerprint !== plan.fingerprint) return false;
		return this.#history !== undefined && historyDigest(input.frames.slice(0, -1)) === this.#history;
	}

	/** Takes the process for its next turn: it no longer expires on its own. */
	take(): void {
		clearTimeout(this.#expiry);
		this.busy = true;
	}

	/** Lets the process wait for its next turn, calling `expire` at the end of its age. */
	keepWarm(expire: () => void): void {
		this.busy = false;
		this.lastUsedAt = Date.now();
		// Nothing waits for it: it must not keep the worker running.
		this.#expiry = setTimeout(expire, Math.max(0, this.#createdAt + PROCESS_MAX_AGE_MS - Date.now())).unref();
	}

	/**
	 * Answers `input`; a `continuation` sends only its last frame. Rejects in words Pi's retry logic knows
	 * (`turn-outcome.ts`), or with the reason of `input.signal`, which ends the process.
	 */
	async run(input: ClaudeTurnInput, continuation: boolean): Promise<ClaudeTurnOutput> {
		input.signal?.throwIfAborted();
		if (this.#closing !== undefined) throw new Error(PROCESS_CLOSED_ERROR);
		this.#delivered = false;
		this.#history = undefined;
		let sawMessageStop = false;
		let answered = false;
		const deliver = (event: AnthropicStreamEvent) => {
			this.#delivered = true;
			if (event.type === "message_stop") sawMessageStop = true;
			input.onEvent?.(event);
		};
		let sent: RewrittenRequest | undefined;
		const turn = this.#relay.beginTurn({
			onEvent: deliver,
			rewrite: (body) => {
				sent = rewriteTurnRequest(body, input);
				return { body: sent.body, betas: [...(input.betas ?? []), ...sent.betas] };
			},
		});
		this.#turn = turn;
		const abort = () => this.#stop();
		input.signal?.addEventListener("abort", abort, { once: true });
		try {
			const uuid = await this.#replay(continuation ? input.frames.slice(-1) : input.frames, input.signal);
			const ended = await this.#awaitResult(uuid, turn, deliver, input.signal);
			answered = true;
			await this.#relay.settled();
			input.signal?.throwIfAborted();
			const outcome = turnOutcomeOf({
				...ended,
				relayed: relayedAnswerOf(turn),
				sawMessageStop,
				stderr: this.#stderr,
				usageCreditsAllowed: usageCreditsAllowed({ ...process.env, ...input.env }),
			});
			if (outcome.kind === "failed") throw outcome.error;
			const { message, usage } = outcome;
			// After an error of its own, as about a cut-off answer, Claude Code may hold messages Pi doesn't have.
			if (ended.nativeError === undefined) this.#remember(input, message);
			return {
				message,
				usage,
				relay: {
					upstreamRequests: Number(turn.used),
					blockedRequests: turn.denied,
					...(turn.requestId === undefined ? {} : { requestId: turn.requestId }),
				},
				systemMessages: sent?.systemMessages,
				effort: sent?.effort,
				rateLimit: ended.rateLimit,
			};
		} catch (error) {
			// However it broke off, closing it was why. An outcome Claude Code still told stands: it may be about billing.
			if (this.#closing === undefined || answered || input.signal?.aborted) throw error;
			throw new Error(PROCESS_CLOSED_ERROR, { cause: error });
		} finally {
			input.signal?.removeEventListener("abort", abort);
			this.#relay.finishTurn();
		}
	}

	/** Whether the process holds the conversation as Pi does, and can take its next message. */
	get canStayWarm(): boolean {
		return this.#history !== undefined;
	}

	/**
	 * Notes the history the process now holds. After a tool call it holds a wrong one: Claude Code already got the inert
	 * server's denial, while Pi will add the real result.
	 */
	#remember(input: ClaudeTurnInput, message: NativeMessage): void {
		if (message.content.some(({ type }) => type === "tool_use")) return;
		const { content } = message;
		this.#history = historyDigest([...input.frames, { type: "assistant", message: { role: "assistant", content } }]);
	}

	/** Writes `frames`, waiting for the history among them to be taken; the id of the one to answer. */
	async #replay(frames: readonly NativeFrame[], signal: AbortSignal | undefined): Promise<string> {
		let uuid = "";
		for (const frame of frames) {
			uuid = await this.#write(frame);
			if (frame.shouldQuery !== false) continue;
			for (;;) {
				const event = await this.#nextEvent(signal, "Claude Code exited before acknowledging history replay");
				if (event.type !== "result") continue;
				if (event.num_turns !== 0 || event.is_error) {
					throw new Error("Claude Code rejected zero-turn history replay");
				}
				break;
			}
		}
		return uuid;
	}

	/** Writes `frame` under a new id, which Claude Code names in the frame's result; that id. */
	async #write(frame: NativeFrame): Promise<string> {
		const { stdin } = this.#child;
		if (!stdin?.writable) throw new Error("Claude Code stdin closed during history replay");
		const uuid = randomUUID();
		// A process that ended never drains its input.
		if (!stdin.write(`${JSON.stringify({ ...frame, uuid })}\n`))
			await Promise.race([once(stdin, "drain"), this.#exit]);
		return uuid;
	}

	/** Reads Claude Code's output until the result of the message `uuid`. */
	async #awaitResult(
		uuid: string,
		turn: RelayTurn,
		deliver: (event: AnthropicStreamEvent) => void,
		signal: AbortSignal | undefined,
	): Promise<Pick<FinishedTurn, "result" | "printed" | "nativeError" | "rateLimit">> {
		let printed: NativeMessage | undefined;
		let nativeError: string | undefined;
		let rateLimit: ClaudeRateLimit | undefined;
		for (;;) {
			const event = await this.#nextEvent(signal, "Claude Code exited before completing its response");
			switch (event.type) {
				case "assistant": {
					const error = printedErrorText(event);
					if (error === undefined) printed = event.message;
					else nativeError = error;
					break;
				}
				case "result":
					if (!answersAnotherMessage(event, uuid)) return { result: event, printed, nativeError, rateLimit };
					break;
				case "rate_limit_event":
					rateLimit = event.rate_limit_info ?? rateLimit;
					break;
				case "stream_event":
					// The relay's capture tells the same events first.
					if (!turn.used) deliver(event.event);
					break;
			}
		}
	}

	/** The next event; rejects with why the process ended when there is none. */
	async #nextEvent(signal: AbortSignal | undefined, ended: string): Promise<NativeOutputEvent> {
		const event = await this.#events.next(signal, this.#timeoutMs);
		if (event !== undefined) return event;
		const exit = await this.#exit;
		if (exit.kind === "notStarted") throw exit.error;
		if (exit.signal !== null) throw new Error(`Claude Code exited from signal ${exit.signal}`);
		const said = redactedEnd(this.#stderr.trim(), 500);
		throw new Error(`${ended} (exit ${exit.code ?? "unknown"}${said ? `: ${said}` : ""})`);
	}

	/** Ends the process and its request at once, without waiting. */
	#stop(): void {
		clearTimeout(this.#expiry);
		this.#relay.finishTurn();
		killCliProcessTree(this.#child);
	}

	/** Ends the process and removes what it had; the same end for every call. */
	close(): Promise<void> {
		this.#closing ??= (async () => {
			this.#stop();
			await Promise.all([this.#events.ended, this.#exit, this.#relay.close()]);
			await rm(this.#folder, { recursive: true, force: true });
		})();
		return this.#closing;
	}
}

/** The arguments of a process that answers as `model` and runs nothing of its own. */
function launchArguments(model: string, files: { system: string; settings: string }, mcpConfig: object): string[] {
	return [
		"-p",
		"--model",
		model,
		"--input-format",
		"stream-json",
		"--output-format",
		"stream-json",
		"--verbose",
		"--include-partial-messages",
		"--tools",
		"",
		"--system-prompt-file",
		files.system,
		"--settings",
		files.settings,
		"--setting-sources",
		"",
		"--strict-mcp-config",
		"--disable-slash-commands",
		"--max-turns",
		"1",
		"--permission-mode",
		"dontAsk",
		"--no-session-persistence",
		"--mcp-config",
		JSON.stringify(mcpConfig),
	];
}

/** How the process ended. */
type ProcessExit =
	| { readonly kind: "exited"; readonly code: number | null; readonly signal: string | null }
	| { readonly kind: "notStarted"; readonly error: Error };

async function exitOf(child: ChildProcess): Promise<ProcessExit> {
	try {
		// Rejects with the process's `error` event; `exit` has these two arguments.
		const [code, signal] = (await once(child, "exit")) as [number | null, string | null];
		return { kind: "exited", code, signal };
	} catch (error) {
		return { kind: "notStarted", error: error instanceof Error ? error : new Error(String(error)) };
	}
}

/** What `turn` did, for the turn's outcome. */
function relayedAnswerOf(turn: RelayTurn): RelayedAnswer {
	if (!turn.used) return { kind: "unused" };
	return {
		kind: "used",
		status: turn.status,
		message: turn.capture.message,
		complete: turn.capture.complete,
		errorType: turn.capture.error?.type,
		errorText: turn.errorText(),
		failure: turn.failure,
		upstreamFailed: turn.upstreamFailed,
		denied: turn.denied,
	};
}

/** The text of an error Claude Code printed as an answer; `undefined` for a real answer. */
function printedErrorText({ message, error }: Extract<NativeOutputEvent, { type: "assistant" }>): string | undefined {
	if (!error && !message.error) return undefined;
	return message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
}

/** Whether `result` names the messages it answers, and `uuid` is none of them: an earlier turn's, come late. */
function answersAnotherMessage(result: NativeResult, uuid: string): boolean {
	const ids = result.user_message_uuids;
	return Array.isArray(ids) && ids.length > 0 && !ids.includes(uuid);
}

/** A digest of the history `frames` are, without what differs between an answer as it came and as it is replayed. */
function historyDigest(frames: readonly NativeFrame[]): string {
	return digestOf(frames.map(({ type, message: { role, content } }) => ({ type, role, content })));
}

function digestOf(value: unknown): string {
	return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

/** `value` as JSON that is the same for the same data, whatever its keys' order. */
function canonicalJson(value: unknown): string {
	if (value === undefined) return "null";
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	const fields = Object.entries(value)
		.filter(([, field]) => field !== undefined)
		.sort(([left], [right]) => (left < right ? -1 : 1))
		.map(([key, field]) => `${JSON.stringify(key)}:${canonicalJson(field)}`);
	return `{${fields.join(",")}}`;
}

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

/** How much of a line that is no event an error quotes. */
const QUOTED_LINE_CHARS = 300;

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
