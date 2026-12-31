// Which tools may run again after an interruption: none that a person approves.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { graphTools, mailTools } from "../agent-tools.ts";

const SESSION = ids.session("s1");

describe("the tools a person approves", () => {
	// Never `replay: "safe"`: Durable would run an interrupted call again, a second time on the one yes.
	it("never run again by themselves", () => {
		const approved = [...mailTools(SESSION).tools, ...graphTools(SESSION).tools]
			.filter(({ name }) => name === "send-draft" || name === "write")
			.map(({ name, replay }) => [name, replay ?? "unsafe"]);
		assert.deepEqual(approved, [
			["send-draft", "unsafe"],
			["write", "unsafe"],
		]);
	});
});
