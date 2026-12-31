// The server's live Claude Code catalog: the CLI's status and the models it offers, one for the whole Pi. A refresh
// asks for the status, then the models, and its state never takes a working model away because a refresh is under way
// or failed (`nextCatalogState`). It is shared: whoever asks meanwhile waits for the same one, and it runs to its end
// whether or not they still wait; only the catalog's own end or the deadline stops it.
//
// The list Claude Code gave last is kept as a file in Pi's cache folder. Until the first refresh ends, the catalog is
// that one: a turn asked again after an apply or a restart needs its model there, the built-in fallback models lack the
// newest ones, and Pi ends a turn whose model isn't listed. The file holds Claude Code's own rows, so prices and limits
// are always pi-ai's of today, and the plan, but not the account.

import { join } from "node:path";
import {
	arr,
	checkValue,
	EpochMs,
	epochNow,
	type FacetHost,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	PluginError,
	type Problem,
	reportError,
	type Static,
	str,
	unknown,
	type Writable,
} from "@earendil-works/pi-roam/v1";
import { ModelCatalog, ModelId, ModelsRefreshedAt } from "@earendil-works/pi-roam/v1/providers";
import { loadProvider, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ModelRows, modelDefinition, modelInfo, modelRows } from "@earendil-works/pi-roam/v1/server/providers";
import { JsonCacheFile } from "../../shared/json-cache-file.ts";
import { redactedErrorText } from "../../shared/secret-redaction.ts";
import {
	CLAUDE_INSTALL_HINT,
	CLAUDE_LOGIN_HINT,
	type ClaudeCliCheck,
	checkClaudeCli,
	claudePlanName,
	discoverClaudeCatalog,
	findClaudeCommand,
	readClaudeVersion,
} from "./claude-cli.ts";
import {
	type AnthropicModels,
	type ClaudeCatalogRow,
	type ClaudeCodeModel,
	claudeCatalogRowOf,
	claudeModelsOfRows,
	fallbackClaudeModels,
} from "./claude-models.ts";
import { ClaudeCodeCliStatus } from "./contract.ts";
import { messages } from "./messages.ts";
import { claudeCodeProviderPlugin } from "./plugin.ts";

/** What the catalog holds. */
export type ClaudeCatalogState = {
	/** The last check of the CLI; `undefined`: none ended yet. */
	readonly cli: ClaudeCliCheck | undefined;
	readonly version: string | undefined;
	readonly models: readonly ClaudeCodeModel[];
	readonly refreshedAt: ModelsRefreshedAt;
	/** Why the last refresh didn't list the models, though the CLI is logged in. */
	readonly problem: string | undefined;
};

/** A step of a refresh. */
export type ClaudeCatalogEvent =
	/** The CLI was checked; `fallback` is offered while nothing better is held. */
	| {
			readonly kind: "checked";
			readonly cli: ClaudeCliCheck;
			readonly version?: string;
			readonly fallback: readonly ClaudeCodeModel[];
	  }
	| { readonly kind: "listed"; readonly models: readonly ClaudeCodeModel[]; readonly at: EpochMs }
	| { readonly kind: "failed"; readonly reason: string };

/** The live catalog, and the definitions a session's worker fetches (plain JSON; `null`: not offered). */
export const ClaudeCatalog = claudeCodeProviderPlugin.local("catalog", {
	version: 1,
	params: {},
	members: {
		rows: ModelRows,
		catalog: ModelCatalog,
		refreshedAt: ModelsRefreshedAt,
		cliStatus: ClaudeCodeCliStatus,
		definition: method(obj({ model: ModelId }), unknown()),
		refresh: method(obj({})),
	},
});

/** Serves `ClaudeCatalog` on `host`. */
export function serveClaudeCatalog(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ClaudeCatalog, (_params, self) => {
		const state = self.writable<ClaudeCatalogState>(INITIAL_CATALOG_STATE);
		const runtime = self.registry(ServerRuntime);
		const refresh = self.open(
			async (ctx) => {
				const opened = new ClaudeCatalogRefresh(state, savedCatalogFile(runtime.value.cacheDir), ctx.abortSignal);
				await opened.restore();
				return opened;
			},
			(opened) => opened.close(),
		);
		self.onLive(() => refresh.value.start());
		return {
			rows: modelRows(
				self,
				self.derive([state], ([now]) => now.models.map(modelInfo)),
			),
			catalog: self.derive([state], ([now]) => modelCatalogOf(now)),
			refreshedAt: self.derive([state], ([now]) => now.refreshedAt),
			cliStatus: self.derive([state], ([now]) => cliStatusOf(now)),
			definition: async ({ model }) => {
				const found = state.value.models.find(({ id }) => id === model);
				return found === undefined ? null : modelDefinition(found);
			},
			refresh: async () => {
				const outcome = await refresh.value.run();
				if (outcome.kind === "failed") throw refreshError(outcome.reason);
				return null;
			},
		};
	});
}

/** A failed Refresh models, for the person who pressed it. */
function refreshError(reason: string): PluginError {
	const problem: Problem = { message: messages.message("refreshFailed"), details: reason };
	return new PluginError(
		claudeCodeProviderPlugin.id("refresh-failed"),
		`claude-code-provider: the models were not refreshed: ${reason}`,
		problem,
	);
}

/** How long a whole refresh may take: its three CLI commands have 20 s each. */
const REFRESH_DEADLINE_MS = 60_000;

/** What a refresh came to. */
type RefreshOutcome = { readonly kind: "done" } | { readonly kind: "failed"; readonly reason: string };

const DONE: RefreshOutcome = { kind: "done" };

/** The refreshes of one catalog object, one at a time; see the file's head. */
class ClaudeCatalogRefresh {
	readonly #state: Writable<ClaudeCatalogState>;
	readonly #saved: JsonCacheFile<SavedClaudeCatalog>;
	readonly #end = new AbortController();
	#running: Promise<RefreshOutcome> | undefined;

	/** Refreshes `state` until `ended`, the object's end: aborted before Chord drains its work, which a CLI would hold. */
	constructor(
		state: Writable<ClaudeCatalogState>,
		saved: JsonCacheFile<SavedClaudeCatalog>,
		ended: AbortSignal | undefined,
	) {
		this.#state = state;
		this.#saved = saved;
		if (ended?.aborted === true) this.#end.abort();
		else ended?.addEventListener("abort", () => this.#end.abort(), { once: true });
	}

	/** Shows the catalog listed last, if the CLI is still there. Before the object goes live, so nobody sees none. */
	async restore(): Promise<void> {
		const saved = await this.#saved.read();
		const command = saved === undefined ? undefined : await findClaudeCommand(process.env);
		if (saved === undefined || command === undefined) return;
		this.#state.set(savedCatalogState(command, saved, await loadAnthropicModels()));
	}

	/** Refreshes now, or joins the refresh under way. Takes no signal: no caller's leaving may stop the others' refresh. */
	run(): Promise<RefreshOutcome> {
		this.#running ??= this.#refresh().finally(() => {
			this.#running = undefined;
		});
		return this.#running;
	}

	/** Stops the refresh under way and waits for its end; nothing it still finds is shown or saved. */
	async close(): Promise<void> {
		this.#end.abort();
		await this.#running;
	}

	async #refresh(): Promise<RefreshOutcome> {
		const deadline = AbortSignal.timeout(REFRESH_DEADLINE_MS);
		const signal = AbortSignal.any([this.#end.signal, deadline]);
		try {
			const cli = await checkClaudeCli(process.env, signal);
			const version =
				cli.kind === "missing" || cli.command === undefined
					? undefined
					: await readClaudeVersion(cli.command, process.env, signal);
			const anthropic = await loadAnthropicModels();
			// Saved before it is shown, here and below: once a refresh shows its end, it is over.
			if (cli.kind === "missing" || cli.kind === "signedOut") await this.#save(undefined);
			this.#show({ kind: "checked", cli, version, fallback: fallbackClaudeModels(anthropic) });
			if (cli.kind === "missing") return { kind: "failed", reason: CLAUDE_INSTALL_HINT };
			if (cli.kind === "unreadable") return { kind: "failed", reason: cli.detail };
			if (cli.kind === "signedOut") return DONE;
			const rows = await discoverClaudeCatalog(process.env, signal);
			const at = epochNow();
			const { plan, planTier } = cli;
			await this.#save({ rows, refreshedAt: at, plan, planTier });
			this.#show({ kind: "listed", models: claudeModelsOfRows(rows, anthropic), at });
			return DONE;
		} catch (error) {
			const reason = deadline.aborted
				? `Claude Code didn't answer in ${REFRESH_DEADLINE_MS / 1000} s`
				: redactedErrorText(error);
			this.#show({ kind: "failed", reason });
			return { kind: "failed", reason };
		}
	}

	/** Saves `catalog` for the next start; `undefined` forgets it. A failure costs only that start its models. */
	async #save(catalog: SavedClaudeCatalog | undefined): Promise<void> {
		if (this.#end.signal.aborted) return;
		try {
			await (catalog === undefined ? this.#saved.remove() : this.#saved.write(catalog));
		} catch (error) {
			reportError("claude-code-provider: the model list was not saved", error);
		}
	}

	#show(event: ClaudeCatalogEvent): void {
		if (!this.#end.signal.aborted) this.#state.set(nextCatalogState(this.#state.value, event));
	}

	/** Refreshes at the object's start. Settings shows a missing CLI; any other failure is reported. */
	async start(): Promise<void> {
		const outcome = await this.run();
		if (outcome.kind === "done" || this.#end.signal.aborted || this.#state.value.cli?.kind === "missing") return;
		reportError("claude-code-provider: the models were not refreshed", outcome.reason);
	}
}

/** pi-ai's Anthropic models: their names, prices and limits. */
async function loadAnthropicModels(): Promise<AnthropicModels> {
	const provider = await loadProvider("anthropic");
	if (provider === undefined) throw new Error("claude-code-provider: Pi Roam has no Anthropic provider");
	return new Map(provider.getModels().map((model) => [model.id, model]));
}

/** Never `none`: a refresh also finds a new install or login, and `none` would hide Refresh models from Settings. */
const NEVER_REFRESHED: ModelsRefreshedAt = { kind: "never" };

/** The state before the first check. */
export const INITIAL_CATALOG_STATE: ClaudeCatalogState = {
	cli: undefined,
	version: undefined,
	models: [],
	refreshedAt: NEVER_REFRESHED,
	problem: undefined,
};

/**
 * The state before the first check when the CLI, still at `command`, listed `saved` before: as ready as it was then, for
 * a turn that can't wait for the check. Whose account it is, the check says.
 */
export function savedCatalogState(
	command: string,
	{ rows, refreshedAt, plan, planTier }: SavedClaudeCatalog,
	anthropic: AnthropicModels,
): ClaudeCatalogState {
	return {
		...INITIAL_CATALOG_STATE,
		cli: { kind: "signedIn", command, plan, planTier },
		models: claudeModelsOfRows(rows, anthropic),
		refreshedAt: { kind: "refreshed", at: refreshedAt },
	};
}

/** The state after `event`. Only a missing or logged-out CLI takes models away. */
export function nextCatalogState(before: ClaudeCatalogState, event: ClaudeCatalogEvent): ClaudeCatalogState {
	switch (event.kind) {
		case "checked": {
			const { cli, version, fallback } = event;
			const checked = { ...before, cli, version, problem: undefined };
			if (cli.kind === "missing" || cli.kind === "signedOut") {
				return { ...checked, models: [], refreshedAt: NEVER_REFRESHED };
			}
			// A status that can't be read says nothing about the models held.
			if (cli.kind === "unreadable" || before.models.length > 0) return checked;
			return { ...checked, models: fallback, refreshedAt: NEVER_REFRESHED };
		}
		case "listed":
			return {
				...before,
				models: event.models,
				refreshedAt: { kind: "refreshed", at: event.at },
				problem: undefined,
			};
		case "failed":
			// Before the first check ended, there is no login to show: the failure is the status.
			return before.cli === undefined
				? { ...before, cli: { kind: "unreadable", detail: event.reason } }
				: { ...before, problem: event.reason };
	}
}

/** The state as the kind's public CLI status. */
export function cliStatusOf(state: ClaudeCatalogState): ClaudeCodeCliStatus {
	return definedFields(cliStatusFields(state));
}

function cliStatusFields({ cli, version, problem }: ClaudeCatalogState): ClaudeCodeCliStatus {
	const unknownLogin = { checking: false, available: true, loggedIn: false, subscription: false };
	switch (cli?.kind) {
		case undefined:
			return { ...unknownLogin, checking: true, available: false };
		case "missing":
			return { ...unknownLogin, available: false, detail: CLAUDE_INSTALL_HINT };
		case "unreadable":
			return { ...unknownLogin, version, path: cli.command, detail: cli.detail, diagnostic: true };
		case "signedOut":
			return { ...unknownLogin, version, path: cli.command, detail: CLAUDE_LOGIN_HINT };
		case "signedIn":
			return {
				checking: false,
				available: true,
				loggedIn: true,
				subscription: cli.plan !== undefined,
				version,
				path: cli.command,
				account: cli.account,
				plan: claudePlanName(cli),
				detail: problem,
			};
	}
}

/** `fields` without the undefined ones. Chord can't send a state whose field became `undefined`: a page would miss it. */
function definedFields<T extends object>(fields: T): T {
	// Only keys whose value reads as undefined go, which every such field's type allows to be absent.
	return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;
}

const LISTED: ModelCatalog = { kind: "listed" };

/** Whether the models can be listed: failed only when the CLI is why there are none. */
function modelCatalogOf({ cli, models }: ClaudeCatalogState): ModelCatalog {
	if (models.length > 0 || (cli?.kind !== "missing" && cli?.kind !== "unreadable")) return LISTED;
	return {
		kind: "failed",
		message: messages.message("catalogFailed"),
		details: cli.kind === "missing" ? CLAUDE_INSTALL_HINT : cli.detail,
	};
}

const StoredCatalog = obj({
	rows: arr(unknown()),
	refreshedAt: EpochMs,
	plan: opt(str()),
	planTier: opt(str()),
});

/** A catalog Claude Code listed: its rows, when, and the subscription it was for. */
export type SavedClaudeCatalog = Omit<Static<typeof StoredCatalog>, "rows"> & {
	readonly rows: readonly ClaudeCatalogRow[];
};

/** The saved catalog's file under Pi's `cacheDir`. */
export function savedCatalogFile(cacheDir: string): JsonCacheFile<SavedClaudeCatalog> {
	return new JsonCacheFile(join(cacheDir, claudeCodeProviderPlugin.name, "catalog.json"), savedCatalogOf);
}

/** The catalog in what was `stored`; `undefined` for anything else, or without a usable row. */
function savedCatalogOf(stored: unknown): SavedClaudeCatalog | undefined {
	if (checkValue(StoredCatalog, stored) !== undefined) return undefined;
	// Checked; each row is checked next.
	const catalog = stored as Static<typeof StoredCatalog>;
	const rows = catalog.rows.flatMap((row) => claudeCatalogRowOf(row) ?? []);
	return rows.length === 0 ? undefined : { ...catalog, rows };
}
