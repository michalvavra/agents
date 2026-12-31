// Claude Code's rows as pi-ai definitions: ids sessions can keep, routes that survive the way to the worker, and no
// prompt cache lifetimes. Pure.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPromptCacheTtlMs } from "@earendil-works/pi-ai";
import {
	claudeCatalogRowOf,
	claudeCodeRouteOf,
	claudeModelOfRow,
	claudeModelsOfRows,
	fallbackClaudeModels,
} from "../claude-models.ts";
import { ANTHROPIC_MODELS } from "./claude-fixture.ts";

const row = (value: string, resolvedModel?: string) => ({
	value,
	...(resolvedModel === undefined ? {} : { resolvedModel }),
	displayName: value,
	description: "Test model",
});

const OPUS_ROW = {
	value: "opus[1m]",
	resolvedModel: "claude-opus-5-5[1m]",
	displayName: "Opus (1M context)",
	description: "Opus 5.5 with 1M context",
	supportsEffort: true,
	supportedEffortLevels: ["low", "high", "max"],
	supportsAdaptiveThinking: true,
};

describe("Claude Code's model definitions", () => {
	it("fall back to Claude Code's selectable model families, with their routes", () => {
		assert.deepEqual(
			fallbackClaudeModels(ANTHROPIC_MODELS).map(({ id, claudeCodeRoute }) => [
				id,
				claudeCodeRoute.route,
				claudeCodeRoute.nativeToolChanges,
			]),
			[
				["claude-opus-5-5", "opus[1m]", true],
				["claude-fable-5-1", "claude-fable-5-1[1m]", true],
				["claude-sonnet-5", "sonnet", false],
				["claude-haiku-4-5-20251001", "haiku", false],
			],
		);
	});

	it("take a known model's name, prices and levels from pi-ai, under its canonical id", () => {
		const opus = claudeModelOfRow(OPUS_ROW, ANTHROPIC_MODELS);
		assert.equal(opus.id, "claude-opus-5-5");
		assert.equal(opus.name, "Claude Opus 5.5");
		assert.equal(opus.api, "claude-code-stream-json");
		assert.equal(opus.provider, "claude-code");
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
	});

	it("carry their route through JSON to the worker, which takes no model without one", () => {
		const opus = claudeModelOfRow(OPUS_ROW, ANTHROPIC_MODELS);
		assert.deepEqual(claudeCodeRouteOf(JSON.parse(JSON.stringify(opus))), {
			route: "opus[1m]",
			nativeToolChanges: true,
			adaptiveThinking: true,
			disabledThinking: false,
			effortMarkers: true,
		});
		const { claudeCodeRoute: _route, ...bare } = opus;
		assert.throws(() => claudeCodeRouteOf(bare), /Claude Code has no route for the model claude-opus-5-5/u);
	});

	it("offer a model pi-ai doesn't know from its row alone, without prices", () => {
		const future = claudeModelOfRow(row("future", "claude-future-1"), ANTHROPIC_MODELS);
		assert.equal(future.id, "claude-future-1");
		assert.equal(future.name, "future (Claude Code)");
		assert.deepEqual(future.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
	});

	it("keep a model whose row has thinking fields of another type, as if they weren't there", () => {
		const plain = { ...row("sonnet", "claude-sonnet-5"), newField: { any: "thing" } };
		assert.deepEqual(claudeCatalogRowOf({ ...plain, ...OPUS_ROW }), { ...plain, ...OPUS_ROW });
		for (const odd of [null, "yes", 1, [1]]) {
			const fields = { supportsEffort: odd, supportedEffortLevels: odd, supportsAdaptiveThinking: odd };
			assert.deepEqual(claudeCatalogRowOf({ ...plain, ...fields }), plain, JSON.stringify(odd));
		}
		for (const bad of [null, "sonnet", { value: "sonnet" }, { ...plain, value: 1 }, { ...plain, resolvedModel: 1 }]) {
			assert.equal(claudeCatalogRowOf(bad), undefined, JSON.stringify(bad));
		}
	});

	// D1: Pi keeps a cache warm by repeating the last request with `maxTokens: 1`, which no warm Claude Code process can
	// continue: it ended the one the conversation's next message would have used.
	it("have no prompt cache lifetime, so Pi never warms their cache", () => {
		const anthropic = ANTHROPIC_MODELS.get("claude-opus-5-5")!;
		assert.ok(getPromptCacheTtlMs(anthropic, { cacheRetention: "short" }), "Pi warms Anthropic's own model");
		const models = [...fallbackClaudeModels(ANTHROPIC_MODELS), claudeModelOfRow(OPUS_ROW, ANTHROPIC_MODELS)];
		for (const model of models) {
			assert.equal("promptCache" in model, false, model.id);
			for (const cacheRetention of ["short", "long"] as const) {
				assert.equal(getPromptCacheTtlMs(model, { cacheRetention }), undefined, model.id);
			}
		}
	});

	it("leave out the default row, unless it stands for a model no other row names", () => {
		const offered = (rows: ReturnType<typeof row>[]) =>
			claudeModelsOfRows(rows, ANTHROPIC_MODELS).map(({ id, claudeCodeRoute }) => [id, claudeCodeRoute.route]);
		const defaultRow = row("default", "claude-opus-5-5[1m]");
		assert.deepEqual(
			offered([defaultRow, row("opus[1m]", "claude-opus-5-5[1m]"), row("sonnet", "claude-sonnet-5")]),
			[
				["claude-opus-5-5", "opus[1m]"],
				["claude-sonnet-5", "sonnet"],
			],
		);
		assert.deepEqual(offered([defaultRow, row("sonnet")]), [
			["claude-opus-5-5", "default"],
			["claude-sonnet-5", "sonnet"],
		]);
	});
});
