// The live Antigravity catalog on the server: what the official CLI last said of itself and its models, checked at the
// start, every four hours, five minutes after a failure, and when a person asks. One check runs at a time and everyone
// who asks meanwhile shares it: it runs to its end whoever stops waiting, bounded by the object's end and a deadline.
// Until the first check ends, as after an apply or a restart, the models are the ones saved from the last list: Pi drops a
// model from a session as soon as it isn't listed, and with it the turn that waits for it. They are kept in a file in Pi's
// cache folder. It is only a cache: one that can't be read, or is of another shape, counts as none, and the next check
// writes it anew.

import { join } from "node:path";
import {
	arr,
	BACKGROUND_CONTEXT,
	type Context,
	EpochMs,
	epochNow,
	type FacetHost,
	type JsonValue,
	method,
	obj,
	oneOf,
	type PiRoamPrincipal,
	PluginError,
	reportError,
	type Static,
	str,
	unknown,
	type Writable,
} from "@earendil-works/pi-roam/v1";
import { ModelCatalog, ModelId, ModelsRefreshedAt } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import {
	CheckSchedule,
	type ModelDefinitionSource,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
} from "@earendil-works/pi-roam/v1/server/providers";
import { JsonCacheFile, storedAs } from "../../shared/json-cache-file.ts";
import { type AgyCheck, checkAgyCli } from "./agy-check.ts";
import { findAgyCommand } from "./agy-cli.ts";
import { AGY_LEVELS, type AgyModel, agyModelDefinition } from "./agy-models.ts";
import { AntigravityCliStatus, AntigravityProviderKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { antigravityProviderPlugin } from "./plugin.ts";

/** How long the listed models stand before the CLI is asked again. */
const CATALOG_REFRESH_MS = 4 * 60 * 60 * 1000;
/** How soon a check that listed nothing is tried again. */
const CATALOG_RETRY_MS = 5 * 60 * 1000;

/** The server's live Antigravity catalog and the model definitions a session worker fetches. */
export const AntigravityCatalog = antigravityProviderPlugin.local("catalog", {
	version: 1,
	params: {},
	members: {
		rows: ModelRows,
		catalog: ModelCatalog,
		refreshedAt: ModelsRefreshedAt,
		cliStatus: AntigravityCliStatus,
		/** The CLI's path, `null` without one. */
		command: method(obj({}), unknown()),
		definition: method(obj({ model: ModelId }), unknown()),
		refresh: method(obj({})),
	},
});

/** The last check (none before the first ended, unless a list was saved), and the models last listed: a failure other than a logout keeps them. */
export type CatalogState = {
	readonly check: AgyCheck | undefined;
	readonly models: readonly AgyModel[];
	readonly refreshedAt: ModelsRefreshedAt;
};

/** Never `none`: a refresh also finds a new install or login, and `none` would hide Refresh models from Settings. */
const NEVER_REFRESHED: ModelsRefreshedAt = { kind: "never" };

/** The state before the first check. Never changed. */
export const UNCHECKED_CATALOG: CatalogState = { check: undefined, models: [], refreshedAt: NEVER_REFRESHED };

/** The state after `check`, given the one before. */
export function nextCatalogState(before: CatalogState, check: AgyCheck): CatalogState {
	switch (check.kind) {
		case "listed":
			return { check, models: check.models, refreshedAt: { kind: "refreshed", at: epochNow() } };
		case "missing":
		case "loggedOut":
			return { check, models: [], refreshedAt: NEVER_REFRESHED };
		case "failed":
			return { ...before, check };
	}
}

/** The state before the first check when the CLI at `command` listed its models before: as ready as it was then. */
export function savedCatalogState(command: string, { models, refreshedAt }: SavedAgyModels): CatalogState {
	return { check: { kind: "listed", command, models }, models, refreshedAt: { kind: "refreshed", at: refreshedAt } };
}

/** The state as Settings shows the CLI. */
export function cliStatusOf({ check, models }: CatalogState): AntigravityCliStatus {
	if (check === undefined) return { checking: true, available: false, loggedIn: false };
	if (check.kind === "missing") return { checking: false, available: false, loggedIn: false };
	const { command: path, version } = check;
	const installed = { checking: false, available: true, version, path };
	switch (check.kind) {
		case "loggedOut":
			return definedFields({ ...installed, loggedIn: false });
		case "failed":
			// A failure says nothing of the login: only an account or models agy gave do. `detail` tells it from a logout.
			return definedFields({
				...installed,
				loggedIn: check.account !== undefined || models.length > 0,
				account: check.account,
				detail: check.detail,
			});
		case "listed":
			return definedFields({ ...installed, loggedIn: true, account: check.account, plan: check.plan });
	}
}

/**
 * `value` without its fields that are `undefined`, as Chord serves values: JSON, in which a field is there or it isn't.
 * One that is there and `undefined` makes the comparison with the value before throw, and whoever holds the object never
 * hears of the change.
 */
function definedFields<T extends object>(value: T): T {
	// Only optional fields can be `undefined`, and `T` allows those to be missing.
	return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T;
}

/** Whether the models can be listed: only a failure with none kept says no. A missing login is the status's to tell. */
export function modelCatalogOf({ check, models }: CatalogState): ModelCatalog {
	if (check?.kind !== "failed" || models.length > 0) return { kind: "listed" };
	return { kind: "failed", message: messages.message("catalogFailed"), details: check.detail };
}

/** What a check came to; `stopped`: the object ended first, and nothing changed. */
export type CheckOutcome =
	| { readonly kind: "done" }
	| { readonly kind: "failed"; readonly reason: string }
	| { readonly kind: "stopped" };

/** Asks the CLI. Rejects only once `ended` aborts. */
export type AskAgy = (ended: AbortSignal) => Promise<AgyCheck>;

/** The part of a writable the checks use. */
type CatalogStateCell = Pick<Writable<CatalogState>, "value" | "set">;

/** The part of the saved models the checks use. */
type SavedModels = Pick<JsonCacheFile<SavedAgyModels>, "write" | "remove">;

/** The checks of one catalog object. */
export class CatalogChecks {
	readonly #state: CatalogStateCell;
	readonly #ask: AskAgy;
	readonly #saved: SavedModels;
	readonly #schedule = new CheckSchedule();
	readonly #ended = new AbortController();
	#running: Promise<CheckOutcome> | undefined;

	constructor(state: CatalogStateCell, ask: AskAgy, saved: SavedModels) {
		this.#state = state;
		this.#ask = ask;
		this.#saved = saved;
	}

	/** Checks now, or shares the check under way. It takes no caller's signal: others may wait for the same check. */
	check(): Promise<CheckOutcome> {
		this.#running ??= this.#check().finally(() => {
			this.#running = undefined;
		});
		return this.#running;
	}

	/** Checks at once and whenever one is due, until `ctx` ends; a failure is reported. */
	async schedule(ctx: Context): Promise<void> {
		this.#schedule.dueIn(0);
		await this.#schedule.run(async (context) => {
			const outcome = await this.check();
			if (outcome.kind === "failed") {
				reportError("michalvavra.antigravity-provider: the models were not refreshed", outcome.reason, context);
			}
		}, ctx);
	}

	/**
	 * Stops the check under way and every later one, and answers once it has stopped: its agy process and folder are gone
	 * then. What it finds is never shown.
	 */
	async end(): Promise<void> {
		this.#ended.abort();
		await this.#running;
	}

	async #check(): Promise<CheckOutcome> {
		const ended = this.#ended.signal;
		try {
			ended.throwIfAborted();
			const check = await this.#ask(ended);
			ended.throwIfAborted();
			this.#state.set(nextCatalogState(this.#state.value, check));
			this.#schedule.dueIn(check.kind === "listed" ? CATALOG_REFRESH_MS : CATALOG_RETRY_MS);
			await this.#save(check);
			return check.kind === "failed" ? { kind: "failed", reason: check.detail } : { kind: "done" };
		} catch (error) {
			if (!ended.aborted) throw error;
			// Never due again: the loop would ask at once for a time that has passed.
			this.#schedule.dueAt(Number.POSITIVE_INFINITY);
			return { kind: "stopped" };
		}
	}

	/** Saves listed models for the next start, and forgets them with the CLI or its login; a failure says nothing of them. */
	async #save(check: AgyCheck): Promise<void> {
		const { refreshedAt } = this.#state.value;
		try {
			if (check.kind === "missing" || check.kind === "loggedOut") await this.#saved.remove();
			if (check.kind !== "listed" || refreshedAt.kind !== "refreshed") return;
			const models = check.models.map((model) => ({ ...model, levels: [...model.levels] }));
			await this.#saved.write({ models, refreshedAt: refreshedAt.at });
		} catch (error) {
			reportError("michalvavra.antigravity-provider: the models were not saved", error, BACKGROUND_CONTEXT);
		}
	}
}

/** The error of a refresh whose check didn't list the models for `reason`. */
function catalogRefreshError(reason: string): PluginError {
	const code = antigravityProviderPlugin.id("refresh-failed");
	return new PluginError(code, `michalvavra.antigravity-provider: the models were not refreshed: ${reason}`, {
		message: messages.message("catalogFailed"),
	});
}

/** Serves the live catalog on `host`. */
export function serveAntigravityCatalog(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(AntigravityCatalog, (_params, self) => {
		const state = self.writable<CatalogState>(UNCHECKED_CATALOG);
		const runtime = self.registry(ServerRuntime);
		const saved = savedModelsFile(runtime.value.cacheDir);
		const checks = new CatalogChecks(state, (ended) => checkAgyCli({ env: process.env, signal: ended }), saved);
		self.open(
			async (ctx) => {
				// Aborted at the object's end, before Chord waits for its calls: a refresh under way must not hold that up.
				ctx.abortSignal?.addEventListener("abort", () => void checks.end(), { once: true });
				// Before the object goes live, so nobody sees it without its models.
				const list = await saved.read();
				const command = findAgyCommand(process.env);
				if (list !== undefined && command !== undefined) state.set(savedCatalogState(command, list));
			},
			() => checks.end(),
		);
		self.onLive((ctx) => checks.schedule(ctx));
		return {
			rows: modelRows(
				self,
				self.derive([state], ([{ models }]) => models.map((model) => modelInfo(agyModelDefinition(model)))),
			),
			catalog: self.derive([state], ([now]) => modelCatalogOf(now)),
			refreshedAt: self.derive([state], ([now]) => now.refreshedAt),
			cliStatus: self.derive([state], ([now]) => cliStatusOf(now)),
			command: async () => {
				const { check } = state.value;
				return check === undefined || check.kind === "missing" ? null : check.command;
			},
			definition: async ({ model }) => {
				const found = state.value.models.find(({ id }) => id === model);
				return found === undefined ? null : modelDefinition(agyModelDefinition(found));
			},
			refresh: async () => {
				const outcome = await checks.check();
				if (outcome.kind === "failed") throw catalogRefreshError(outcome.reason);
				return null;
			},
		};
	});
}

/** The Antigravity model definitions served to Pi Roam's model pickers and session workers. */
export const ANTIGRAVITY_MODEL_DEFINITIONS: ModelDefinitionSource = {
	kind: AntigravityProviderKind.name,
	definition: async (_thing, model, ctx) => {
		const catalog = await ctx.get(AntigravityCatalog, {});
		// Plain JSON, as `modelDefinition` made it; `unknown` in the schema.
		return ((await catalog.definition({ model }, ctx)) ?? undefined) as JsonValue | undefined;
	},
};

/** A list of agy's models (`AgyModel`), and when agy gave it. */
export const SavedAgyModels = obj({
	models: arr(obj({ id: str({ min: 1 }), name: str(), levels: arr(oneOf(...AGY_LEVELS)) }), { min: 1 }),
	refreshedAt: EpochMs,
});
export type SavedAgyModels = Static<typeof SavedAgyModels>;

/** The file with the last list, in Pi's cache folder. */
export function savedModelsFile(cacheDir: string): JsonCacheFile<SavedAgyModels> {
	const path = join(cacheDir, antigravityProviderPlugin.id("catalog"), "models.json");
	return new JsonCacheFile(path, storedAs(SavedAgyModels));
}
