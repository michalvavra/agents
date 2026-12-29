// The provider factory: one deep interface over the ACP protocol. With tools declared and a session id, the agent runs
// through the loopback MCP bridge (bridged-stream.ts); without tools (plain chat, compaction), the text-only path
// flattens the transcript into one prompt.

import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	calculateCost,
	createAssistantMessageEventStream,
	getCurrentTools,
	type Model,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import type { AcpAdapter, AcpProvider, AcpStreamOptions } from "./adapter.ts";
import { type AgyHome, makeAgyHome } from "./agy-home.ts";
import { streamAcpBridged } from "./bridged-stream.ts";
import { AcpClient } from "./client.ts";
import { applyModelOptions } from "./options.ts";
import { buildPromptText, emptyUsage, mapStopReason, promptBlocks } from "./prompt-text.ts";
import { redactText } from "./redact.ts";
import { TurnUsage } from "./turn-usage.ts";
import { synthesizeUsage } from "./usage-estimate.ts";

/** Builds a provider over `adapter`: its streams and nothing else. */
export function createAcpProvider(adapter: AcpAdapter): AcpProvider {
	return {
		stream(model, context, options) {
			const tools = getCurrentTools(context.messages);
			if (options?.sessionId !== undefined && tools.length > 0) {
				return streamAcpBridged(adapter, model, context, options);
			}
			return streamAcpText(adapter, model, context, options);
		},
	};
}

export function streamAcpText(
	adapter: AcpAdapter,
	model: Model<Api>,
	context: TranscriptContext,
	options?: AcpStreamOptions,
): AssistantMessageEventStream {
	const stream = createAssistantMessageEventStream();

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

		let client: AcpClient | undefined;
		let sessionId: string | undefined;
		let home: AgyHome | undefined;
		const usage = new TurnUsage();
		let started = false;
		let activeKind: "thinking" | "text" | undefined;
		let activeIndex: number | undefined;
		let textBuf = "";
		let thoughtBuf = "";

		const ensureStart = () => {
			if (started) return;
			started = true;
			stream.push({ type: "start", partial: output });
		};

		const closeActiveBlock = () => {
			if (activeIndex === undefined || !activeKind) return;
			const block = output.content[activeIndex];
			if (activeKind === "thinking" && block?.type === "thinking") {
				stream.push({
					type: "thinking_end",
					contentIndex: activeIndex,
					content: block.thinking,
					partial: output,
				});
			} else if (activeKind === "text" && block?.type === "text") {
				stream.push({
					type: "text_end",
					contentIndex: activeIndex,
					content: block.text,
					partial: output,
				});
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

		const finishAborted = () => {
			closeActiveBlock();
			output.stopReason = "aborted";
			stream.push({ type: "error", reason: "aborted", error: output });
			stream.end(output);
		};

		const onAbort = () => {
			if (!client) return;
			if (sessionId) client.cancel(sessionId);
			else void client.close();
		};
		options?.signal?.addEventListener("abort", onAbort, { once: true });

		try {
			if (options?.signal?.aborted) {
				finishAborted();
				return;
			}

			const env = options?.env ?? {};
			home = makeAgyHome();
			const spec = adapter.spawn(env, home);
			const promptText = buildPromptText(context);

			client = new AcpClient({
				spawn: spec,
				cwd: home.workspace,
				clientInfo: adapter.clientInfo,
				onUpdate: (_sid, update) => {
					if (!update) return;
					if (update.kind === "usage") usage.update(update.used, update.turn);
					else if (update.kind === "thought") appendDelta("thinking", update.delta);
					else if (update.kind === "text") appendDelta("text", update.delta);
				},
			});

			await client.initialize();
			if (options?.signal?.aborted) {
				finishAborted();
				return;
			}

			const session = await client.newSession(home.workspace);
			sessionId = session.sessionId;
			if (options?.signal?.aborted) {
				finishAborted();
				return;
			}

			await applyModelOptions(adapter, client, sessionId, session.configOptions, model, options ?? {});
			if (options?.signal?.aborted) {
				finishAborted();
				return;
			}

			const result = await client.prompt(sessionId, promptBlocks(promptText, context.messages));
			ensureStart();
			closeActiveBlock();

			if (!usage.addTo(output.usage, result.usage)) {
				const est = synthesizeUsage(promptText, textBuf, thoughtBuf);
				output.usage.input = est.inputTokens;
				output.usage.output = est.outputTokens;
				output.usage.reasoning = est.reasoningTokens;
				output.usage.totalTokens = est.totalTokens;
			}
			calculateCost(model, output.usage);

			const mapped = mapStopReason(result.stopReason, adapter.name);
			output.stopReason = mapped.stopReason;
			if (mapped.errorMessage) output.errorMessage = mapped.errorMessage;
			if (mapped.stopReason === "aborted" || mapped.stopReason === "error") {
				stream.push({ type: "error", reason: mapped.stopReason, error: output });
			} else {
				stream.push({ type: "done", reason: mapped.stopReason, message: output });
			}
			stream.end(output);
		} catch (err) {
			closeActiveBlock();
			const message = err instanceof Error ? err.message : String(err);
			output.stopReason = options?.signal?.aborted ? "aborted" : "error";
			output.errorMessage = redactText(message);
			stream.push({ type: "error", reason: output.stopReason, error: output });
			stream.end(output);
		} finally {
			options?.signal?.removeEventListener("abort", onAbort);
			if (client) {
				if (sessionId && !options?.signal?.aborted) await client.closeSession(sessionId);
				await client.close();
			}
			home?.remove();
		}
	})();

	return stream;
}
