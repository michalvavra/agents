// What Settings says for each state a check can find: pure.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cliStatusTexts } from "../cli-status-texts.ts";

describe("the CLI's status texts", () => {
	it("claim a login only where there is one, and ask for one only where there is none", () => {
		const installed = { checking: false, available: true };
		const failed = { ...installed, detail: "network down" };
		assert.deepEqual(
			[
				cliStatusTexts({ checking: true, available: false, loggedIn: false }),
				cliStatusTexts({ checking: false, available: false, loggedIn: false }),
				cliStatusTexts({ ...installed, loggedIn: false }),
				cliStatusTexts({ ...installed, loggedIn: true }),
				cliStatusTexts({ ...failed, loggedIn: true }),
				cliStatusTexts({ ...failed, loggedIn: false }),
			],
			[
				{ line: "checking", login: "loginUnknown" },
				{ line: "statusMissing", login: "loggedOut", todo: "installInstructions" },
				{ line: "signedOut", login: "loggedOut", todo: "loginInstructions" },
				{ line: "signedIn", login: "loggedIn" },
				{ line: "signedIn", login: "loggedIn" },
				{ line: "statusUnreadable", login: "loginUnknown" },
			],
		);
	});
});
