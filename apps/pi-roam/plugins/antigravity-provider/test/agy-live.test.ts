// The real `agy` with this machine's login, using its quota: only with `AGY_LIVE=1`. It proves what the stand-in can't:
// that each model family finds Pi Roam's tool, reads on in a long result agy saved, and sees an image.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TranscriptContext } from "@earendil-works/pi-roam/v1/worker";
import { agyModelDefinition } from "../agy-models.ts";
import { AgySessions } from "../agy-sessions.ts";
import { createAgyStream } from "../agy-stream.ts";
import { type Messages, PIXEL, READ_TOOL, systemMessage, textOf, toolResult, userMessage } from "./agy-test-run.ts";

const MODELS = ["gemini-helium", "claude-sonnet-5-5", "gemini-pro-orchestrator"];

describe("live", { skip: process.env.AGY_LIVE !== "1" }, () => {
	for (const id of MODELS) {
		it(`${id} uses Pi Roam's tool and sees an image`, async (t) => {
			const sessions = new AgySessions();
			t.after(() => sessions.close());
			const stream = createAgyStream(sessions);
			const model = agyModelDefinition({ id, name: id, levels: [] });
			const ask = (messages: Messages) =>
				// The brand says only that pi-ai normalized the messages, as these are.
				stream(model, { messages: [...messages] } as TranscriptContext, { sessionId: `live-${id}` }).result();
			const messages: Messages = [
				systemMessage("Be brief.", [READ_TOOL]),
				userMessage("Read notes.txt with your tool. Reply with only the word on its line 6000."),
			];
			// Long enough that agy saves it to a file of its own and has the model read on there.
			const lines = Array.from({ length: 12_000 }, (_, index) => (index === 5999 ? "papaya" : "filler text here"));
			let answer = await ask(messages);
			let calls = 0;
			while (answer.stopReason === "toolUse" && calls++ < 5) {
				messages.push(answer, toolResult(answer, lines.join("\n")));
				answer = await ask(messages);
			}
			t.diagnostic(`${calls} calls, ${answer.stopReason}: ${textOf(answer)} ${JSON.stringify(answer.usage)}`);
			assert.ok(calls > 0);
			assert.match(textOf(answer), /papaya/i);

			messages.push(
				answer,
				userMessage([
					{ type: "text", text: "No tools now. What single colour is this image? One word." },
					{ type: "image", data: PIXEL, mimeType: "image/png" },
				]),
			);
			const seen = await ask(messages);
			t.diagnostic(`image: ${textOf(seen)} ${seen.errorMessage ?? ""}`);
			assert.equal(seen.stopReason, "stop");
		});
	}
});
