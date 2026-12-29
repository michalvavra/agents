// Which account's credential is read: the configuration folder's, and the keychain's only for the default folder.

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { type KeychainReader, readClaudeCredential } from "../claude-credentials.ts";
import { testFolder } from "./claude-fixture.ts";

const stored = (accessToken: string) => JSON.stringify({ claudeAiOauth: { accessToken, expiresAt: 5 } });
const defaultKeychain: KeychainReader = async () => stored("default account");

describe("Claude Code's credential", () => {
	for (const name of ["CLAUDE_CONFIG_DIR", "PI_CLAUDE_CODE_CONFIG_DIR"]) {
		it(`is none for a ${name} without one, never the default account's`, async (t) => {
			const folder = await testFolder(t);
			let asked = 0;
			const keychain: KeychainReader = async (signal) => {
				asked += 1;
				return defaultKeychain(signal);
			};
			assert.equal(await readClaudeCredential({ [name]: folder }, undefined, keychain), undefined);
			assert.equal(asked, 0);
		});

		it(`is ${name}'s own file`, async (t) => {
			const folder = await testFolder(t);
			await writeFile(join(folder, ".credentials.json"), stored("own account"));
			assert.deepEqual(await readClaudeCredential({ [name]: folder }, undefined, defaultKeychain), {
				accessToken: "own account",
				expiresAt: 5,
			});
		});
	}

	it("comes from the keychain for the default folder without a file", async (t) => {
		// `homedir` follows this variable, so the person's own folder stays unread.
		const variable = process.platform === "win32" ? "USERPROFILE" : "HOME";
		const before = process.env[variable];
		t.after(() => {
			if (before === undefined) delete process.env[variable];
			else process.env[variable] = before;
		});
		process.env[variable] = await testFolder(t);
		await mkdir(join(homedir(), ".claude"));
		assert.deepEqual(await readClaudeCredential({}, undefined, defaultKeychain), {
			accessToken: "default account",
			expiresAt: 5,
		});
	});

	it("is none in a file without a token", async (t) => {
		const folder = await testFolder(t);
		for (const text of ["no json", "null", "{}", '{"claudeAiOauth":{"accessToken":1}}']) {
			await writeFile(join(folder, ".credentials.json"), text);
			assert.equal(await readClaudeCredential({ CLAUDE_CONFIG_DIR: folder }), undefined, text);
		}
	});
});
