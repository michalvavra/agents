// Pi's tools as Claude Code sees them: names it accepts, schemas Anthropic accepts, the inventory of the inert MCP
// server and the same tools as the request declares them. Claude Code can ask for a tool, never run one.

import { createHash } from "node:crypto";
import type { Tool } from "@earendil-works/pi-roam/v1/worker";

/** What Claude Code puts before the names of the inert MCP server's tools (the server is called `pi`). */
export const CLAUDE_TOOL_PREFIX = "mcp__pi__";

/** A tool in the inert MCP server's inventory. */
export type ClaudeToolManifest = {
	readonly name: string;
	readonly description: string;
	readonly inputSchema: Record<string, unknown>;
};

/** A tool as Anthropic's API takes it. */
export type NativeToolDeclaration = Record<string, unknown>;

/** Pi's tools, prepared for one turn. */
export type ClaudeToolSet = {
	readonly manifest: ClaudeToolManifest[];
	readonly nativeTools: NativeToolDeclaration[];
	/** Pi's name of each tool by its wire name, without the prefix. */
	readonly piNames: ReadonlyMap<string, string>;
};

/** Pi's tool `name` as Claude Code takes it: the same in the inventory and in replay, whatever the tools' order. */
export function wireToolName(name: string): string {
	if (/^[A-Za-z0-9_-]{1,50}$/u.test(name)) return name;
	const digest = createHash("sha256").update(name).digest("hex").slice(0, 8);
	return `${name.replace(/[^A-Za-z0-9_-]/gu, "_").slice(0, 41)}_${digest}`;
}

/** Pi's tool `name` as Claude names it in requests and answers. */
export function nativeToolName(name: string): string {
	return `${CLAUDE_TOOL_PREFIX}${wireToolName(name)}`;
}

/**
 * Pi's name of the tool Claude calls `nativeName`. Claude can name a tool Pi never declared: its name passes through,
 * since Pi answers it with a "not found" result the model can recover from.
 */
export function piToolName(nativeName: string, piNames: ReadonlyMap<string, string>): string {
	const wireName = nativeName.startsWith(CLAUDE_TOOL_PREFIX)
		? nativeName.slice(CLAUDE_TOOL_PREFIX.length)
		: nativeName;
	return piNames.get(wireName) ?? wireName;
}

/** `schema` without the `null` variants Claude Code doesn't take, at every depth. */
function withoutNullVariants(schema: unknown): unknown {
	if (Array.isArray(schema)) return schema.map(withoutNullVariants);
	if (typeof schema !== "object" || schema === null) return schema;
	const output: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(schema)) output[key] = withoutNullVariants(value);

	if (Array.isArray(output.type) && output.type.includes("null")) {
		const remaining = output.type.filter((type) => type !== "null");
		output.type = remaining.length === 1 ? remaining[0] : remaining;
	}
	if (Array.isArray(output.anyOf)) {
		const variants: unknown[] = output.anyOf;
		const nonNull = variants.filter(
			(variant) =>
				!(typeof variant === "object" && variant !== null && "type" in variant && variant.type === "null"),
		);
		if (nonNull.length === 1 && nonNull.length !== variants.length) {
			delete output.anyOf;
			Object.assign(output, nonNull[0]);
		}
	}
	return output;
}

/** A tool's input schema as Anthropic takes it: an object, without compositions at its top. */
export function claudeInputSchema(schema: unknown): Record<string, unknown> {
	// A tool's parameters are a JSON Schema object, and the function keeps an object one.
	const normalized = withoutNullVariants(schema) as Record<string, unknown>;
	for (const key of ["oneOf", "allOf", "anyOf"]) delete normalized[key];
	if (!normalized.type) normalized.type = "object";
	if (normalized.type === "object" && (typeof normalized.properties !== "object" || normalized.properties === null)) {
		normalized.properties = {};
	}
	return normalized;
}

/** Prepares `tools` for a turn. Throws when two of them get one name. */
export function prepareClaudeTools(tools: readonly Tool[]): ClaudeToolSet {
	const piNames = new Map<string, string>();
	const manifest: ClaudeToolManifest[] = [];
	const nativeTools: NativeToolDeclaration[] = [];
	for (const { name, description, parameters } of tools) {
		const wireName = wireToolName(name);
		if (piNames.has(wireName)) throw new Error(`Duplicate Claude Code tool name: ${wireName}`);
		piNames.set(wireName, name);
		const schema = claudeInputSchema(parameters);
		manifest.push({ name: wireName, description, inputSchema: schema });
		nativeTools.push({ name: nativeToolName(name), description, input_schema: schema });
	}
	return { manifest, nativeTools, piNames };
}
