// Pi's tools under names and schemas Claude Code and Anthropic accept. Pure.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Tool } from "@earendil-works/pi-ai";
import { CLAUDE_TOOL_PREFIX, claudeInputSchema, piToolName, prepareClaudeTools } from "../claude-tools.ts";

function tool(name: string): Tool {
	return { name, description: name, parameters: { type: "object", properties: {} } } as unknown as Tool;
}

describe("Claude Code's tools", () => {
	it("keeps valid names and aliases long names without conflating shared prefixes", () => {
		const prefix = "x".repeat(50);
		const names = [prefix, `${prefix}a`, prefix.repeat(2), "probe.v2"];
		const { manifest, nativeTools, piNames } = prepareClaudeTools(names.map(tool));
		assert.equal(manifest[0]?.name, prefix);
		manifest.forEach(({ name }, i) => {
			assert.match(name, /^[A-Za-z0-9_-]{1,50}$/u);
			assert.equal(nativeTools[i]?.name, CLAUDE_TOOL_PREFIX + name);
			assert.equal(piNames.get(name), names[i]);
		});
		assert.throws(() => prepareClaudeTools([tool("probe"), tool("probe")]), /Duplicate/);
	});

	it("drops null variants and top-level compositions from schemas", () => {
		const nullable = { type: "object", properties: { value: { anyOf: [{ type: "string" }, { type: "null" }] } } };
		assert.deepEqual(claudeInputSchema(nullable), { type: "object", properties: { value: { type: "string" } } });
		assert.deepEqual(claudeInputSchema({ type: ["object", "null"] }), { type: "object", properties: {} });
		assert.deepEqual(claudeInputSchema({ oneOf: [{ type: "object" }, { type: "string" }] }), {
			type: "object",
			properties: {},
		});
	});

	it("names a tool as Pi does, one Pi never declared too", () => {
		const { piNames, nativeTools } = prepareClaudeTools([tool("probe.v2")]);
		assert.equal(piToolName(String(nativeTools[0]?.name), piNames), "probe.v2");
		assert.equal(piToolName("mcp__pi__unknown", piNames), "unknown");
	});
});
