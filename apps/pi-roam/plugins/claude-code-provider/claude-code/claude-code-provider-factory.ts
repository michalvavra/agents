import type { AuthContext, Provider, ProviderEnv } from "@earendil-works/pi-ai";
import { CLAUDE_CODE_ENV_NAMES, CLAUDE_CODE_PROVIDER_NAME } from "../own.ts";
import { CLAUDE_CODE_LOGIN_HINT, discoverClaudeCodeModels, getClaudeCodeStatus } from "./claude-code-cli.ts";
import {
	CLAUDE_CODE_API_ID,
	CLAUDE_CODE_PROVIDER_ID,
	claudeCodeFallbackModels,
	claudeCodeModelFromDiscovery,
	prepareClaudeCodeModelCatalog,
} from "./claude-code-model-catalog.ts";
import { claudeCodeRuntimeNow } from "./claude-code-runtime.ts";
import { streamClaudeCode } from "./claude-code-stream.ts";

async function providerEnvironment(ctx: AuthContext): Promise<ProviderEnv | undefined> {
	const env: ProviderEnv = {};
	await Promise.all(
		CLAUDE_CODE_ENV_NAMES.map(async (name) => {
			const value = await ctx.env(name);
			if (value !== undefined) env[name] = value;
		}),
	);
	return Object.keys(env).length ? env : undefined;
}

// Pi resolves provider-scoped settings (such as PI_CLAUDE_CODE_COMMAND) only
// through auth hooks. Remember the latest values so model discovery and the
// status command look at the same Claude Code installation as requests do.
let lastProviderEnv: ProviderEnv | undefined;

/** The environment used to locate and configure Claude Code. */
export function claudeCodeProviderEnvironment(): Record<string, string | undefined> {
	return { ...process.env, ...lastProviderEnv };
}

/** Builds the worker's Claude Code provider after the host's pi-ai runtime and fallback catalog are ready. */
export async function createClaudeCodeProvider(): Promise<Provider> {
	await prepareClaudeCodeModelCatalog();
	const runtime = claudeCodeRuntimeNow();
	const fallbackModels = await claudeCodeFallbackModels();
	let discoveredIds: Set<string> | undefined;
	const externalOAuthMarker = () => ({
		type: "oauth" as const,
		access: "claude-code-external",
		refresh: "claude-code-external",
		expires: Date.now() + 365 * 24 * 60 * 60 * 1_000,
	});
	return runtime.createProvider({
		id: CLAUDE_CODE_PROVIDER_ID,
		name: CLAUDE_CODE_PROVIDER_NAME,
		baseUrl: "process://claude-code",
		auth: {
			apiKey: {
				name: "Claude Code login",
				// Report the external Claude Code subscription as OAuth-shaped auth so
				// Pi can label list-price accounting as "(sub)". Requests still resolve
				// through this ambient method; credentials remain owned by Claude Code.
				async check({ ctx, signal }) {
					const providerEnv = await providerEnvironment(ctx);
					lastProviderEnv = providerEnv;
					const status = await getClaudeCodeStatus(claudeCodeProviderEnvironment(), signal);
					// Only report the provider as configured when Claude Code is
					// installed and logged in, so Pi hides its models otherwise.
					if (!status.available || !status.loggedIn) return undefined;
					return {
						type: status.subscription ? "oauth" : "api_key",
						source: status.subscription ? `Claude Code ${status.plan ?? "subscription"}` : "Claude Code CLI",
					};
				},
				async resolve({ ctx, signal }) {
					signal.throwIfAborted();
					const providerEnv = await providerEnvironment(ctx);
					lastProviderEnv = providerEnv;
					return {
						auth: { apiKey: "external-process" },
						env: providerEnv,
						source: "Claude Code CLI",
					};
				},
			},
			// Metadata marker for Pi's subscription-aware UI. This is deliberately
			// not the request auth path and never imports Claude Code credentials.
			// Login and logout are handled by the Claude Code CLI itself.
			oauth: {
				name: "Claude Code subscription (managed by Claude Code)",
				isSubscription: true,
				async login() {
					throw new Error(
						"Claude Code manages its own login. Run `claude auth login` in a terminal instead; " +
							"this provider uses it automatically.",
					);
				},
				async refresh(_credential, signal) {
					const status = await getClaudeCodeStatus(claudeCodeProviderEnvironment(), signal);
					if (!status.subscription) throw new Error(status.detail ?? CLAUDE_CODE_LOGIN_HINT);
					return externalOAuthMarker();
				},
				async toAuth() {
					return { apiKey: "external-process" };
				},
			},
		},
		models: fallbackModels,
		async fetchModels({ signal }) {
			const discovered = await discoverClaudeCodeModels(claudeCodeProviderEnvironment(), signal);
			const models = await Promise.all(discovered.map(claudeCodeModelFromDiscovery));
			discoveredIds = new Set(models.map((model) => model.id));
			return models;
		},
		filterModels(models) {
			const ids = discoveredIds;
			return ids ? models.filter((model) => ids.has(model.id)) : models;
		},
		api: {
			stream: streamClaudeCode,
			streamSimple: streamClaudeCode,
		},
	});
}

export { CLAUDE_CODE_API_ID, CLAUDE_CODE_PROVIDER_ID };
