import assert from "node:assert/strict";
import test from "node:test";
import {
	claudeCodeFallbackModels,
	claudeCodeModelFromDiscovery,
	claudeCodeModelsFromDiscovery,
	nativeClaudeCodeModel,
	supportsClaudeCodeNativeToolChanges,
} from "../claude-code/claude-code-model-catalog.ts";

import { claudeCodeTestRuntimeReady } from "./claude-code-test-runtime.ts";

await claudeCodeTestRuntimeReady;

test("fallback catalog matches Claude Code's selectable model families", async () => {
	const models = await claudeCodeFallbackModels();
	assert.deepEqual(
		models.map((model) => model.id),
		["claude-opus-5-5", "claude-fable-5-1", "claude-sonnet-5", "claude-haiku-4-5-20251001"],
	);
	assert.equal(nativeClaudeCodeModel("default"), "default");
	assert.equal(nativeClaudeCodeModel("claude-opus-5-5"), "opus[1m]");
	assert.equal(nativeClaudeCodeModel("claude-sonnet-5"), "sonnet");
	assert.equal(supportsClaudeCodeNativeToolChanges("claude-opus-5-5"), true);
	assert.equal(supportsClaudeCodeNativeToolChanges("claude-fable-5-1"), true);
	assert.equal(supportsClaudeCodeNativeToolChanges("claude-sonnet-5"), false);
});

test("maps discovered aliases to stable canonical Pi model ids", async () => {
	const opus = await claudeCodeModelFromDiscovery({
		value: "opus[1m]",
		resolvedModel: "claude-opus-5-5[1m]",
		displayName: "Opus (1M context)",
		description: "Opus 5.5 with 1M context",
		supportsEffort: true,
		supportedEffortLevels: ["low", "high", "max"],
		supportsAdaptiveThinking: true,
	});
	assert.equal(opus.id, "claude-opus-5-5");
	assert.equal(opus.name, "Claude Opus 5.5");
	assert.equal(opus.contextWindow, 1_000_000);
	assert.deepEqual(opus.cost, { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 });
	assert.deepEqual(opus.thinkingLevelMap, {
		off: null,
		minimal: null,
		low: "low",
		medium: "medium",
		high: "high",
		xhigh: "xhigh",
		max: "max",
	});

	// Roam delivers model definitions as JSON to a different process. The route and capabilities must survive that trip.
	const delivered = JSON.parse(JSON.stringify(opus)) as typeof opus;
	assert.equal(nativeClaudeCodeModel(delivered), "opus[1m]");
	assert.equal(supportsClaudeCodeNativeToolChanges(delivered), true);
	assert.deepEqual(delivered.claudeCodeRoute, {
		route: "opus[1m]",
		nativeToolChanges: true,
		adaptiveThinking: true,
		disabledThinking: false,
	});

	const future = await claudeCodeModelFromDiscovery({
		value: "future",
		resolvedModel: "claude-future-1",
		displayName: "Future",
		description: "A newly available model",
	});
	assert.equal(future.id, "claude-future-1");
	assert.equal(future.cost.input, 0);
});

test("offers no Default row, only the models it stands for", async () => {
	const row = (value: string, resolvedModel?: string) => ({
		value,
		...(resolvedModel === undefined ? {} : { resolvedModel }),
		displayName: value,
		description: "Test model",
	});
	const listed = await claudeCodeModelsFromDiscovery([
		row("default", "claude-opus-5-5[1m]"),
		row("opus[1m]", "claude-opus-5-5[1m]"),
		row("sonnet", "claude-sonnet-5"),
	]);
	assert.deepEqual(
		listed.map(({ id, name, claudeCodeRoute }) => [id, name, claudeCodeRoute.route]),
		[
			["claude-opus-5-5", "Claude Opus 5.5", "opus[1m]"],
			["claude-sonnet-5", "Claude Sonnet 5", "sonnet"],
		],
	);
	// A default nothing else names stays selectable, as the model it is.
	const alone = await claudeCodeModelsFromDiscovery([row("default", "claude-opus-5-5[1m]"), row("sonnet")]);
	assert.deepEqual(
		alone.map(({ id, claudeCodeRoute }) => [id, claudeCodeRoute.route]),
		[
			["claude-opus-5-5", "default"],
			["claude-sonnet-5", "sonnet"],
		],
	);
});
