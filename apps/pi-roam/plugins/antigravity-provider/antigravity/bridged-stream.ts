// The bridged stream: a Pi Roam model provider over an ACP CLI with tool use. Pi Roam's current tools are exposed to
// the agent through the loopback MCP server (`bridge.ts`). When the agent calls one, the stream ends with a `toolCall`
// block and `stopReason: "toolUse"`; Pi Roam runs the tool and calls the provider again with the `toolResult`, which
// answers the parked MCP call and lets the agent continue. State is kept per `options.sessionId` (stable per
// conversation).

import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	calculateCost,
	createAssistantMessageEventStream,
	getCurrentSystemPrompt,
	getCurrentTools,
	type Model,
	type Tool,
	type ToolCall,
	type ToolResultMessage,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import { type AcpAdapter, type AcpStreamOptions, permissionAllowed } from "./adapter.ts";
import { makeAgyHome } from "./agy-home.ts";
import {
	type AgentSession,
	bridgeOf,
	dropSession,
	ensureMcpServer,
	getSession,
	type McpContent,
	type McpToolResult,
	newSessionRecord,
	newToken,
	rejectCall,
	resolveCall,
	sessionIds,
	toolsKey,
} from "./bridge.ts";
import { AcpClient, type AcpPromptResult } from "./client.ts";
import { applyModelOptions } from "./options.ts";
import {
	buildPromptText,
	emptyUsage,
	mapStopReason,
	promptBlocks,
	trailingUserMessages,
	userText,
} from "./prompt-text.ts";
import { redactText } from "./redact.ts";
import { synthesizeUsage } from "./usage-estimate.ts";

/** How long a parked session waits for Pi Roam's tool result before the agent is closed. */
const PARK_TTL_MS = 10 * 60 * 1000;

/** How long parallel MCP tools/call requests are collected into one toolUse turn. */
const PARALLEL_WINDOW_MS = 50;

/** The toolCall ids each live session already emitted to Pi Roam (a call that arrived after the parallel window is not in this set yet). */
const emittedCalls = new WeakMap<AgentSession, Set<string>>();

function emittedOf(session: AgentSession): Set<string> {
	let set = emittedCalls.get(session);
	if (set === undefined) {
		set = new Set();
		emittedCalls.set(session, set);
	}
	return set;
}

/** Closes the session of `sessionId` and forgets it. */
export async function closeSession(sessionId: string): Promise<void> {
	const session = getSession(sessionId);
	if (session === undefined) return;
	dropSession(session);
	try {
		if (session.acpSessionId !== "") session.client.cancel(session.acpSessionId);
	} catch {
		// The session may already be gone.
	}
	await session.client.close().catch(() => {});
	session.home.remove();
}

/** Closes every session (the worker or the plugin ends). */
export async function closeAllSessions(): Promise<void> {
	await Promise.all(sessionIds().map(closeSession));
}

async function openSession(
	adapter: AcpAdapter,
	sessionId: string,
	model: Model<Api>,
	options: AcpStreamOptions,
	tools: readonly Tool[],
): Promise<AgentSession> {
	const token = newToken();
	const home = makeAgyHome(bridgeOf(token, await ensureMcpServer(), tools));
	let session: AgentSession | undefined;
	let client: AcpClient | undefined;
	try {
		client = new AcpClient({
			spawn: adapter.spawn(options.env ?? {}, home),
			cwd: home.workspace,
			clientInfo: adapter.clientInfo,
			onUpdate: (_sid, update) => {
				if (update?.kind === "usage") session?.usage.update(update.used, update.turn);
				session?.onUpdate?.(update);
			},
			onPermission: async (params) => {
				const outcome = adapter.permissionOutcome(params, home);
				if (session !== undefined && !permissionAllowed(params, outcome)) session.refusedNative = true;
				return outcome;
			},
		});
		// Registered before the agent starts: it lists the tools as soon as its session opens.
		session = newSessionRecord(sessionId, token, client, home, tools);
		await client.initialize();
		const opened = await client.newSession(home.workspace);
		session.acpSessionId = opened.sessionId;
		session.configOptions = await applyModelOptions(
			adapter,
			client,
			opened.sessionId,
			opened.configOptions,
			model,
			options,
		);
		session.appliedOptions = optionKey(adapter, model, options);
		return session;
	} catch (error) {
		if (session !== undefined) dropSession(session);
		await client?.close().catch(() => {});
		home.remove();
		throw error;
	}
}

function mcpResultOf(msg: ToolResultMessage): McpToolResult {
	const content: McpContent[] = [];
	for (const item of msg.content) {
		if (item.type === "text") content.push({ type: "text", text: item.text });
		else if (item.type === "image") content.push({ type: "image", data: item.data, mimeType: item.mimeType });
	}
	return msg.isError ? { content, isError: true } : { content };
}

/** Arms the parked-session TTL: a session Pi Roam never continues is closed after PARK_TTL_MS. */
function armTtl(session: AgentSession): void {
	if (session.ttl !== undefined) clearTimeout(session.ttl);
	session.ttl = setTimeout(() => {
		void closeSession(session.sessionId);
	}, PARK_TTL_MS);
	session.ttl.unref?.();
}

/** Waits `ms`, ending early when `signal` aborts. */
function abortablePause(ms: number, signal: AbortSignal | undefined): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			resolve();
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/** The model and effort choices the adapter would apply now, as one comparable key. */
function optionKey(adapter: AcpAdapter, model: Model<Api>, options: AcpStreamOptions): string {
	const modelChoice = adapter.modelOption(model);
	const effortChoice = adapter.effortOption(model, options);
	return JSON.stringify([modelChoice.id, modelChoice.value, effortChoice?.id ?? "", effortChoice?.value ?? ""]);
}

/** Reapplies the model and effort options when they changed since the session last had them (a live conversation). */
async function syncModelOptions(
	session: AgentSession,
	adapter: AcpAdapter,
	model: Model<Api>,
	options: AcpStreamOptions,
): Promise<void> {
	const key = optionKey(adapter, model, options);
	if (session.appliedOptions === key) return;
	session.configOptions = await applyModelOptions(
		adapter,
		session.client,
		session.acpSessionId,
		session.configOptions ?? [],
		model,
		options,
	);
	session.appliedOptions = key;
}

/** Whether the transcript was rewound, compacted, or continued by another provider since the live session was last sent it. */
function transcriptDiverged(session: AgentSession, context: TranscriptContext, model: Model<Api>): boolean {
	if (session.messageCount === undefined) return false;
	if (context.messages.length < session.messageCount) return true;
	const previous = context.messages[session.messageCount - 1] as { readonly timestamp?: number } | undefined;
	if (previous?.timestamp !== session.lastTimestamp) return true;
	// The live session only knows the turns it was sent. An assistant message from another provider or API means a
	// different model answered in between (a mid-conversation model switch), which this session never saw.
	for (let index = session.messageCount; index < context.messages.length; index++) {
		const msg = context.messages[index] as
			| { readonly role?: unknown; readonly api?: unknown; readonly provider?: unknown }
			| undefined;
		if (msg?.role !== "assistant") continue;
		if (msg.api !== model.api || msg.provider !== model.provider) return true;
	}
	return false;
}

export function streamAcpBridged(
	adapter: AcpAdapter,
	model: Model<Api>,
	context: TranscriptContext,
	options: AcpStreamOptions,
): AssistantMessageEventStream {
	const stream = createAssistantMessageEventStream();
	const sessionId = options.sessionId;
	if (sessionId === undefined) {
		queueMicrotask(() => {
			stream.end();
		});
		return stream;
	}

	void (async () => {
		const output: AssistantMessage = {
			role: "assistant",
			content: [],
			api: model.api,
			provider: model.provider,
			model: model.id,
			usage: emptyUsage(),
			stopReason: "stop",
			timestamp: Date.now(),
		};
		let started = false;
		let activeKind: "thinking" | "text" | undefined;
		let activeIndex: number | undefined;
		let textBuf = "";
		let thoughtBuf = "";
		/** A corrective prompt for the next prompt (a continuation after one that ended with only thoughts). */
		let pendingPrompt: string | undefined;
		let emptyRetries = 0;
		let transientRetries = 0;

		const ensureStart = () => {
			if (started) return;
			started = true;
			stream.push({ type: "start", partial: output });
		};
		const closeActiveBlock = () => {
			if (activeIndex === undefined || !activeKind) return;
			const block = output.content[activeIndex];
			if (activeKind === "thinking" && block?.type === "thinking") {
				stream.push({ type: "thinking_end", contentIndex: activeIndex, content: block.thinking, partial: output });
			} else if (activeKind === "text" && block?.type === "text") {
				stream.push({ type: "text_end", contentIndex: activeIndex, content: block.text, partial: output });
			}
			activeIndex = undefined;
			activeKind = undefined;
		};
		const appendDelta = (kind: "thinking" | "text", delta: string) => {
			if (!delta) return;
			ensureStart();
			if (activeKind !== kind) {
				closeActiveBlock();
				activeKind = kind;
				activeIndex = output.content.length;
				if (kind === "thinking") {
					output.content.push({ type: "thinking", thinking: "" });
					stream.push({ type: "thinking_start", contentIndex: activeIndex, partial: output });
				} else {
					output.content.push({ type: "text", text: "" });
					stream.push({ type: "text_start", contentIndex: activeIndex, partial: output });
				}
			}
			const block = activeIndex !== undefined ? output.content[activeIndex] : undefined;
			if (kind === "thinking" && block?.type === "thinking") {
				thoughtBuf += delta;
				block.thinking += delta;
				stream.push({ type: "thinking_delta", contentIndex: activeIndex!, delta, partial: output });
			} else if (kind === "text" && block?.type === "text") {
				textBuf += delta;
				block.text += delta;
				stream.push({ type: "text_delta", contentIndex: activeIndex!, delta, partial: output });
			}
		};
		const finishError = (message: string) => {
			closeActiveBlock();
			output.stopReason = "error";
			output.errorMessage = message;
			stream.push({ type: "error", reason: "error", error: output });
			stream.end(output);
		};
		const finishAborted = () => {
			closeActiveBlock();
			output.stopReason = "aborted";
			stream.push({ type: "error", reason: "aborted", error: output });
			stream.end(output);
		};
		const onAbort = () => {
			const session = getSession(sessionId);
			if (session === undefined) return;
			session.turn = undefined;
			void closeSession(sessionId);
		};
		options.signal?.addEventListener("abort", onAbort, { once: true });

		/** The usage of what was streamed, estimated: agy gave no counts. */
		const addEstimate = () => {
			const est = synthesizeUsage("", textBuf, thoughtBuf);
			output.usage.output += est.outputTokens;
			output.usage.reasoning = (output.usage.reasoning ?? 0) + est.reasoningTokens;
			output.usage.totalTokens += est.totalTokens;
		};

		/** Emits the parked calls as toolCall blocks and ends the stream with `toolUse`. */
		const park = (session: AgentSession) => {
			ensureStart();
			closeActiveBlock();
			const emitted = emittedOf(session);
			for (const call of [...session.pending.values()]) {
				emitted.add(call.toolCallId);
				const index = output.content.length;
				const toolCall: ToolCall = {
					type: "toolCall",
					id: call.toolCallId,
					name: call.name,
					arguments: call.args as ToolCall["arguments"],
				};
				output.content.push(toolCall);
				stream.push({ type: "toolcall_start", contentIndex: index, partial: output });
				stream.push({
					type: "toolcall_delta",
					contentIndex: index,
					delta: JSON.stringify(call.args),
					partial: output,
				});
				stream.push({ type: "toolcall_end", contentIndex: index, toolCall, partial: output });
			}
			if (!session.usage.addTo(output.usage)) addEstimate();
			calculateCost(model, output.usage);
			output.stopReason = "toolUse";
			stream.push({ type: "done", reason: "toolUse", message: output });
			stream.end(output);
			armTtl(session);
		};

		// Text is held briefly when the provider has a transient startup error (agy's model catalog not loaded yet), so it
		// can be dropped and retried on a fresh session instead of reaching Pi Roam as an answer.
		const transientPolicy = adapter.transient;
		let pendingText = "";
		let transient = false;
		const noteTransient = (text: string) => {
			if (transient || !transientPolicy.detect(text)) return;
			transient = true;
		};
		const flushText = () => {
			if (pendingText === "") return;
			const text = pendingText;
			pendingText = "";
			noteTransient(text);
			if (!transient) appendDelta("text", text);
		};

		try {
			if (options.signal?.aborted) {
				finishAborted();
				return;
			}
			const tools = getCurrentTools(context.messages);
			const toolResults = context.messages.filter((msg): msg is ToolResultMessage => msg.role === "toolResult");

			let session = getSession(sessionId);
			if (session?.ttl !== undefined) {
				clearTimeout(session.ttl);
				session.ttl = undefined;
			}
			// A parked turn resumes by answering its call. If the transcript diverged since that prompt (a compaction, or
			// another model answering in between), the parked session never saw it: reopen with the full transcript.
			if (session?.started && transcriptDiverged(session, context, model)) {
				await closeSession(sessionId);
				session = undefined;
			}

			// A new user message after tool results steers the run: the in-flight turn is cancelled and a new prompt sent.
			const steering = trailingUserMessages(context).length > 0;

			// Answer the parked MCP calls with the tool results of this context.
			if (session !== undefined && session.pending.size > 0) {
				const byId = new Map(toolResults.map((msg) => [msg.toolCallId, msg]));
				const emitted = emittedOf(session);
				let matched = 0;
				for (const toolCallId of [...session.pending.keys()]) {
					const result = byId.get(toolCallId);
					if (result !== undefined) {
						resolveCall(session, toolCallId, mcpResultOf(result));
						matched++;
					}
				}
				// Emitted calls whose result never arrived are rejected so the agent can recover; what stays pending is
				// a late call that arrived after the parallel window and was never emitted.
				for (const toolCallId of [...session.pending.keys()]) {
					if (emitted.has(toolCallId)) rejectCall(session, toolCallId, "No tool result arrived for this call.");
				}
				if (session.pending.size > 0) {
					if (steering) {
						// Late calls of a superseded turn: refuse them so no tool of the old turn runs now.
						for (const toolCallId of [...session.pending.keys()]) {
							rejectCall(session, toolCallId, "The turn was superseded by a new message.");
						}
					} else {
						// Late calls: emit them now instead of waiting on the turn.
						park(session);
						return;
					}
				}
				if (matched === 0) {
					// No result for any parked call: the park was lost. Start a fresh session.
					await closeSession(sessionId);
					session = undefined;
				} else if (steering) {
					// Cancel the in-flight turn and let it settle before the new prompt, so its late updates cannot reach it.
					const previous = session.turn;
					session.turn = undefined;
					session.client.cancel(session.acpSessionId);
					if (previous !== undefined) {
						try {
							await previous.promise;
						} catch {
							await closeSession(sessionId);
							session = undefined;
						}
					}
				}
			}

			if (session === undefined) session = await openSession(adapter, sessionId, model, options, tools);
			let active: AgentSession = session;
			active.tools = tools;

			for (;;) {
				if (options.signal?.aborted) {
					await closeSession(sessionId);
					finishAborted();
					return;
				}
				// A parked turn resumes the agent; a new user turn sends the new message (or the full transcript on a fresh session).
				if (active.turn?.done) active.turn = undefined;
				if (
					active.turn === undefined &&
					active.started &&
					(transcriptDiverged(active, context, model) || active.toolsKey !== toolsKey(tools))
				) {
					// Rewind, compaction or another model's turn: the live session's history no longer matches the transcript. Or
					// other tools: agy reads them once. Start it anew.
					await closeSession(sessionId);
					active = await openSession(adapter, sessionId, model, options, tools);
					active.tools = tools;
				}
				if (active.turn === undefined) {
					await syncModelOptions(active, adapter, model, options);
					const fresh = !active.started;
					const news = trailingUserMessages(context);
					const whole = fresh || news.length === 0;
					const systemPrompt = getCurrentSystemPrompt(context.messages);
					const changed = !whole && systemPrompt && systemPrompt !== active.systemPrompt;
					const base = whole
						? buildPromptText(context)
						: `${changed ? `System (replaces the one before):\n${systemPrompt}\n\nUser:\n` : ""}${userText(news)}`;
					const blocks =
						pendingPrompt === undefined
							? promptBlocks(`${base}${adapter.toolsNote}`, whole ? context.messages : news)
							: promptBlocks(pendingPrompt, []);
					active.systemPrompt = systemPrompt;
					active.usage.begin();
					pendingPrompt = undefined;
					// A new prompt: its own usage estimate and its own native-tool refusal record (a parked turn keeps both).
					textBuf = "";
					thoughtBuf = "";
					active.refusedNative = false;
					active.started = true;
					const last = context.messages[context.messages.length - 1] as
						| { readonly timestamp?: number }
						| undefined;
					active.messageCount = context.messages.length;
					active.lastTimestamp = last?.timestamp;
					const turn: { promise: Promise<AcpPromptResult>; done: boolean } = {
						promise: active.client.prompt(active.acpSessionId, blocks),
						done: false,
					};
					active.turn = turn;
					void turn.promise.then(
						() => {
							turn.done = true;
						},
						() => {
							turn.done = true;
						},
					);
				}

				const turn = active.turn;
				let settled = false;
				let releaseRun: (() => void) | undefined;
				const runDone = new Promise<void>((resolve) => {
					releaseRun = resolve;
				});
				const release = () => {
					if (settled) return;
					settled = true;
					releaseRun?.();
				};
				active.onUpdate = (update) => {
					if (update === null) return;
					if (update.kind === "text") {
						pendingText += update.delta;
						noteTransient(pendingText);
						if (!transient && pendingText.length >= 120) flushText();
					} else if (update.kind === "thought") appendDelta("thinking", update.delta);
				};
				active.onToolCall = () => {
					// Collect parallel tools/call requests that arrive together, then park.
					setTimeout(release, PARALLEL_WINDOW_MS);
				};
				active.onTurnEnd = release;
				turn.promise.then(release, release);
				await runDone;
				active.onUpdate = undefined;
				active.onToolCall = undefined;
				active.onTurnEnd = undefined;
				flushText();

				if (options.signal?.aborted) {
					finishAborted();
					return;
				}

				if (active.pending.size > 0) {
					// Park: the toolCall blocks go to Pi Roam, which runs the tools and calls us again with their results.
					park(active);
					return;
				}

				let result: AcpPromptResult;
				try {
					result = await turn.promise;
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					await closeSession(sessionId);
					finishError(redactText(message));
					return;
				}
				if (transient) {
					const policy = transientPolicy;
					if (transientRetries >= policy.maxRetries) {
						// The provider's startup error persisted: report it, never nudge it.
						await closeSession(sessionId);
						finishError(policy.errorText);
						return;
					}
					transientRetries++;
					active.turn = undefined;
					await closeSession(sessionId);
					await abortablePause(policy.pauseMs, options.signal);
					if (options.signal?.aborted) {
						finishAborted();
						return;
					}
					// Drop what the failed startup attempt streamed (thoughts included): the retry starts clean.
					output.content.length = 0;
					activeKind = undefined;
					activeIndex = undefined;
					textBuf = "";
					thoughtBuf = "";
					pendingText = "";
					transient = false;
					// Continue with a fresh session for the same prompt.
					const freshTools = getCurrentTools(context.messages);
					active = await openSession(adapter, sessionId, model, options, freshTools);
					active.tools = freshTools;
					continue;
				}
				active.turn = undefined;
				ensureStart();
				closeActiveBlock();
				// Usage adds up across the prompts of this stream call (a continued turn runs several).
				if (!active.usage.addTo(output.usage, result.usage)) addEstimate();
				calculateCost(model, output.usage);
				const mapped = mapStopReason(result.stopReason, adapter.name);
				const answered = output.content.some(
					(block) => (block.type === "text" && block.text.trim() !== "") || block.type === "toolCall",
				);
				// A refused native tool can leave the prompt cancelled (Codex answers the only reject option with cancel) or
				// with only thoughts (Antigravity's cascade): continue the same session with a corrective prompt.
				const nativeCancelled =
					result.stopReason === "cancelled" && active.refusedNative === true && options.signal?.aborted !== true;
				if ((mapped.stopReason === "stop" && !answered) || (nativeCancelled && !answered)) {
					// The agent ended the prompt with only thoughts (for example after a refused native tool cancelled its
					// cascade): continue the same session with a corrective prompt before reporting a failure.
					const policy = adapter.emptyAnswer;
					if (emptyRetries < policy.maxRetries) {
						emptyRetries++;
						pendingPrompt = policy.nudge(active.refusedNative === true);
						active.refusedNative = false;
						continue;
					}
					finishError(policy.errorText);
					return;
				}
				output.stopReason = mapped.stopReason;
				if (mapped.errorMessage) output.errorMessage = mapped.errorMessage;
				if (mapped.stopReason === "aborted" || mapped.stopReason === "error") {
					stream.push({ type: "error", reason: mapped.stopReason, error: output });
				} else {
					stream.push({ type: "done", reason: mapped.stopReason, message: output });
					armTtl(active);
				}
				stream.end(output);
				return;
			}
		} catch (error) {
			// Closing the agent for an abort makes whatever waited for it fail.
			if (options.signal?.aborted) finishAborted();
			else finishError(redactText(error instanceof Error ? error.message : String(error)));
		} finally {
			options.signal?.removeEventListener("abort", onAbort);
		}
	})();

	return stream;
}
