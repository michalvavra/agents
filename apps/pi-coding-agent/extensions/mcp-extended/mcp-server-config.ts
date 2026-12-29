/**
 * MCP server configuration as pi reads it: the global `mcp.json`, a trusted project's `.pi/mcp.json`,
 * and servers registered by extensions, plus pi's rules for resolving config values.
 */

import { exec } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";
import {
	isMcpServerOverride,
	mcpNamespace,
	validateMcpServerConfig,
	type McpHttpServerConfig,
	type McpStdioServerConfig,
} from "@earendil-works/pi-mcp";

/** pi-specific fields of an mcp.json entry that pi-mcp's validator leaves alone. */
type PiMcpServerFields = { auth?: { provider?: string }; exposure?: string; toolExposure?: Record<string, string> };

/** An enabled MCP server from pi's configuration. */
export type McpServer = {
	name: string;
	config: (McpHttpServerConfig | McpStdioServerConfig) & PiMcpServerFields;
};

/** An enabled HTTP MCP server. */
export type McpHttpServer = { name: string; config: McpHttpServerConfig & PiMcpServerFields };

/** Where to read MCP servers from. `registered` comes from `pi.getMcpServers()`. */
export type McpServerListOptions = {
	agentDir: string;
	cwd: string;
	projectTrusted: boolean;
	registered: { name: string; config: unknown }[];
};

/** Project overrides may only set these keys of a global server, as in pi. */
const OVERRIDE_KEYS = ["enabled", "exposure", "toolExposure"];
const CONFIG_COMMAND_TIMEOUT_MS = 10_000;
const execAsync = promisify(exec);

/** True for servers that pi connects to over HTTP. */
export function isMcpHttpServer(server: McpServer): server is McpHttpServer {
	return "url" in server.config && typeof server.config.url === "string";
}

/** Same check as pi's isClientMetadataDocumentCallback: pi's CIMD lists `/callback` on loopback hosts. */
export function isPiClientMetadataCallback(redirectUrl: string): boolean {
	const url = URL.parse(redirectUrl);
	return url !== null && url.hostname !== "[::1]" && url.pathname === "/callback";
}

/** True for plain objects (not arrays or null). */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Removes a leading UTF-8 byte order mark. */
export function stripBom(text: string): string {
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** The message of an Error, or the value as text. */
export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function readMcpJsonServers(path: string): Record<string, unknown> {
	if (!existsSync(path)) return {};
	try {
		const parsed: unknown = JSON.parse(stripBom(readFileSync(path, "utf8")));
		return isRecord(parsed) && isRecord(parsed.mcpServers) ? parsed.mcpServers : {};
	} catch {
		return {};
	}
}

const MCP_EXPOSURES = ["codemode", "codemode-deferred", "deferred", "direct", "hidden"];

/**
 * Validates one mcp.json entry like pi: pi-mcp's checks (with pi's CIMD callback rule), plus pi's own
 * `exposure`, `toolExposure`, and `auth` fields. Returns undefined for entries pi would reject.
 */
function validateMcpServerEntry(name: string, raw: unknown): Record<string, unknown> | undefined {
	const result = validateMcpServerConfig(name, raw, {
		checkMetadataDocumentCallback: (callbackUrl) =>
			callbackUrl === undefined || isPiClientMetadataCallback(callbackUrl)
				? undefined
				: 'oauth.clientRegistration "cimd" requires oauth.callbackUrl on localhost or 127.0.0.1 with path /callback',
	});
	if (result.kind === "invalid") return undefined;
	const { exposure, toolExposure, auth } = result.config;
	if (exposure !== undefined && !MCP_EXPOSURES.includes(exposure as string)) return undefined;
	if (toolExposure !== undefined) {
		if (!isRecord(toolExposure)) return undefined;
		if (Object.values(toolExposure).some((value) => !MCP_EXPOSURES.includes(value as string))) return undefined;
	}
	if (auth !== undefined && (!isRecord(auth) || typeof auth.provider !== "string" || !auth.provider)) return undefined;
	return result.config;
}

/**
 * Lists the enabled MCP servers pi would connect, stdio and HTTP, following pi's mcp.json rules: project
 * entries replace global ones, project overrides may only set enabled/exposure/toolExposure, project
 * entries cannot use `auth`, names that share a namespace conflict, and file entries win over registrations.
 */
export function listMcpServers(options: McpServerListOptions): McpServer[] {
	const servers = new Map<string, Record<string, unknown>>();
	const sharesNamespace = (name: string) =>
		[...servers.keys()].some((other) => other !== name && mcpNamespace(other) === mcpNamespace(name));

	const addServer = (name: string, raw: unknown, scope: "global" | "project" | "registered") => {
		if (scope === "project" && isRecord(raw) && isMcpServerOverride(raw)) {
			const base = servers.get(name);
			if (!base || Object.keys(raw).some((key) => !OVERRIDE_KEYS.includes(key))) return;
			const merged = validateMcpServerEntry(name, { ...base, ...raw });
			if (merged) servers.set(name, merged);
			return;
		}
		const config = validateMcpServerEntry(name, raw);
		if (!config || sharesNamespace(name)) return;
		if (scope === "project" && config.auth !== undefined) return;
		servers.set(name, config);
	};

	for (const [name, raw] of Object.entries(readMcpJsonServers(join(options.agentDir, "mcp.json")))) {
		addServer(name, raw, "global");
	}
	if (options.projectTrusted) {
		for (const [name, raw] of Object.entries(readMcpJsonServers(join(options.cwd, CONFIG_DIR_NAME, "mcp.json")))) {
			addServer(name, raw, "project");
		}
	}
	for (const server of options.registered) {
		if (servers.has(server.name) || sharesNamespace(server.name)) continue;
		addServer(server.name, server.config, "registered");
	}

	return [...servers]
		.filter(([, config]) => config.enabled !== false)
		.map(([name, config]) => ({ name, config: config as unknown as McpServer["config"] }));
}

/** True for servers that may serve skills: HTTP and not `exposure: "hidden"`. Stdio servers are never probed. */
export function isMcpSkillServer(server: McpServer): server is McpHttpServer {
	return isMcpHttpServer(server) && server.config.exposure !== "hidden";
}

/** Lists the enabled servers that may serve skills. */
export function listMcpSkillServers(options: McpServerListOptions): McpHttpServer[] {
	return listMcpServers(options).filter(isMcpSkillServer);
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ENV_NAME_PREFIX = /^[A-Za-z_][A-Za-z0-9_]*/;
const commandValueCache = new Map<string, string>();

/**
 * Resolves an mcp.json value as pi does: `!command` uses the command's trimmed output (cached for the
 * process); otherwise `$VAR` and `${VAR}` read the environment, `$$` is a literal `$`, and `$!` a literal
 * `!`. Errors name `description` but never the command, which may contain secrets.
 */
export async function resolveMcpConfigValue(value: string, description: string, signal?: AbortSignal): Promise<string> {
	if (value.startsWith("!")) {
		const cached = commandValueCache.get(value);
		if (cached !== undefined) return cached;
		const output = await execAsync(value.slice(1), {
			timeout: CONFIG_COMMAND_TIMEOUT_MS,
			signal,
			windowsHide: true,
		}).then(
			(result) => result.stdout.trim(),
			() => "",
		);
		signal?.throwIfAborted();
		if (!output) throw new Error(`MCP: failed to resolve ${description} from its shell command`);
		commandValueCache.set(value, output);
		return output;
	}

	let resolved = "";
	let index = 0;
	while (index < value.length) {
		const dollar = value.indexOf("$", index);
		if (dollar < 0) {
			resolved += value.slice(index);
			break;
		}
		resolved += value.slice(index, dollar);
		const next = value[dollar + 1];
		if (next === "$" || next === "!") {
			resolved += next;
			index = dollar + 2;
			continue;
		}
		let name: string;
		if (next === "{") {
			const close = value.indexOf("}", dollar + 2);
			const candidate = close < 0 ? "" : value.slice(dollar + 2, close);
			if (close < 0 || !ENV_NAME.test(candidate)) {
				resolved += close < 0 ? "$" : value.slice(dollar, close + 1);
				index = close < 0 ? dollar + 1 : close + 1;
				continue;
			}
			name = candidate;
			index = close + 1;
		} else {
			const match = ENV_NAME_PREFIX.exec(value.slice(dollar + 1));
			if (!match) {
				resolved += "$";
				index = dollar + 1;
				continue;
			}
			name = match[0];
			index = dollar + 1 + name.length;
		}
		const envValue = process.env[name];
		if (!envValue) throw new Error(`MCP: failed to resolve ${description} from environment variable ${name}`);
		resolved += envValue;
	}
	return resolved;
}
