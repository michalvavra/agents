// One `agy acp` process as its client holds it: a permission request nobody handles, and the environment agy gets.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { AcpClient, readConfigOptions } from "../acp-client.ts";
import { agyEnvironment } from "../agy-cli.ts";
import { makeAgyHome } from "../agy-home.ts";
import { caseFolder, eventually, FAKE_AGY } from "./agy-test-run.ts";

function clientOf(t: TestContext, mode: string) {
	const home = makeAgyHome();
	const log = path.join(caseFolder(t), "log");
	const env = { ...process.env, FAKE_AGY: mode, FAKE_AGY_LOG: log };
	const client = new AcpClient({ command: FAKE_AGY, env, home });
	t.after(async () => {
		await client.close();
		home.remove();
	});
	return { client, logText: () => fs.readFileSync(log, "utf8") };
}

describe("an ACP client", () => {
	it("refuses a permission request when nothing handles them", async (t) => {
		const { client, logText } = clientOf(t, "refused");
		await client.initialize();
		const { sessionId, plan } = await client.newSession();
		assert.equal(plan, "Google AI Pro");
		assert.equal((await client.prompt(sessionId, [{ type: "text", text: "Hi" }])).stopReason, "cancelled");
		assert.match(logText(), /\{"permission":\{"outcome":"selected","optionId":"no"\}\}/);
	});

	it("fails what is under way when it closes, and answers a second close", async (t) => {
		const { client } = clientOf(t, "hang");
		await client.initialize();
		const { sessionId } = await client.newSession();
		const failing = assert.rejects(client.prompt(sessionId, []), /connection closed/);
		await Promise.all([client.close(), client.close(), failing]);
		assert.equal(client.usable, false);
	});

	it("ends a helper agy leaves behind, and fails the prompt although the helper holds the pipes", async (t) => {
		const { client, logText } = clientOf(t, "helper");
		await client.initialize();
		const { sessionId } = await client.newSession();
		await assert.rejects(client.prompt(sessionId, []), /ACP exited \(code=3/);
		const helper = Number(/"helper":(\d+)/.exec(logText())?.[1]);
		await eventually(() => {
			try {
				return !process.kill(helper, 0);
			} catch {
				return true;
			}
		});
	});

	it("fails when the program can't start, and still closes", async (t) => {
		const home = makeAgyHome();
		t.after(() => home.remove());
		const client = new AcpClient({ command: "/nowhere/agy", env: {}, home });
		await assert.rejects(client.initialize(), /ACP error: .*ENOENT/);
		await client.close();
	});

	it("runs agy without the SSH session's variables", () => {
		const env = { PATH: "/bin", SSH_CONNECTION: "1", SSH_CLIENT: "2", SSH_TTY: "3" };
		assert.deepEqual(agyEnvironment(env), { PATH: "/bin" });
	});

	it("reads the options a session offers, whatever else is in the list", () => {
		const raw = [
			{ id: "model", options: [{ value: "a" }, { value: 1 }, null] },
			{ id: "" },
			7,
			{ id: "thought_level" },
		];
		assert.deepEqual(readConfigOptions(raw), [
			{ id: "model", values: ["a"] },
			{ id: "thought_level", values: [] },
		]);
		assert.deepEqual(readConfigOptions("none"), []);
	});
});
