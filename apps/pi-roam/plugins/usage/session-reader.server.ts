// Reads what Pi Roam's sessions used from their stores: `<data>/workers/<session>/store.sqlite`, and each session's
// folder from the server's own. Pi Roam publishes neither layout, so this file is the one place that knows them and the
// one to fix when an update changes them: every read is checked, and a failure is a problem the page shows and the log
// names. It opens every store read only: no store and no write-ahead log (`-wal`) changes. SQLite itself may make or
// rewrite the log's index (`-shm`) beside a store that has a log, as after a worker that crashed.

import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as nextTurn } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { StatProblem } from "./contract.ts";
import { errorWords } from "./failure-log.server.ts";
import type { AnswerPrice } from "./list-prices.server.ts";
import type { SessionAnswer } from "./session-stats.ts";

/** How many entries are read before the server's other work gets a turn. */
const SLICE = 200;

/** The next entries above an entry's id; ids only grow, so a later read goes on from the last one. */
const ANSWERS = `
	SELECT "id",
		json_extract("record", '$.kind') AS "kind",
		json_extract("record", '$.model[0].provider') AS "provider",
		json_extract("record", '$.model[0].model') AS "model",
		json_extract("record", '$.model[0].timestamp') AS "at",
		json_extract("record", '$.model[0].usage.totalTokens') AS "total",
		json_extract("record", '$.model[0].usage.input') AS "input",
		json_extract("record", '$.model[0].usage.output') AS "output",
		json_extract("record", '$.model[0].usage.cacheRead') AS "cached",
		json_extract("record", '$.model[0].usage.cacheWrite') AS "written",
		json_extract("record", '$.model[0].usage.cacheWrite1h') AS "written1h",
		json_extract("record", '$.model[0].usage.cost.total') AS "value"
	FROM "pi.harness.durable:entries"
	WHERE "id" > ?
	ORDER BY "id" LIMIT ${SLICE}`;

const FOLDERS = `
	SELECT "session", json_extract("location", '$.folder') AS "folder"
	FROM "pi.sessions.store:pi.sessions.agents"`;

/** What was read of a session: its files' stamps then, the last entry's id, and its answers. */
type KeptSession = { stamp: string; through: number; answers: Omit<SessionAnswer, "folder" | "covered">[] };

/** A failure to log: what was being read, and why it couldn't be. */
type ReadFailure = { readonly reading: string; readonly error: unknown };

/** One reading of every session. */
type SessionReading = {
	readonly answers: readonly Omit<SessionAnswer, "covered">[];
	readonly problems: readonly StatProblem[];
	readonly failures: readonly ReadFailure[];
};

/** Reads the sessions of the Pi whose data is in `dataDir`, keeping what it read: a session is read again from there. */
export class SessionReader {
	readonly #kept = new Map<string, KeptSession>();
	readonly #dataDir: string;
	readonly #home: string;
	readonly #priceOf: AnswerPrice;

	/** `priceOf` prices the answers that came without a price. */
	constructor(dataDir: string, home: string, priceOf: AnswerPrice) {
		this.#priceOf = priceOf;
		this.#dataDir = dataDir;
		this.#home = home;
	}

	/** Reads what is new in every session; what couldn't be read is named and the rest kept. */
	async read(signal?: AbortSignal): Promise<SessionReading> {
		const failures: ReadFailure[] = [];
		const problems: StatProblem[] = [];
		let folders: Map<string, string> | undefined;
		const server = join(this.#dataDir, "server", "store.sqlite");
		try {
			folders = await this.#folders(server);
		} catch (error) {
			failures.push({ reading: server, error });
			problems.push({ what: "folders", count: 0, detail: errorWords(error) });
		}
		const workers = join(this.#dataDir, "workers");
		let sessions: string[];
		try {
			const found = await readdir(workers, { withFileTypes: true });
			sessions = found.filter((entry) => entry.isDirectory()).map(({ name }) => name);
		} catch (error) {
			// A Pi that has made no session yet has no folder for their workers either.
			if (folders?.size === 0 && isMissing(error)) return { answers: [], problems, failures };
			return {
				answers: [],
				problems: [{ what: "all", count: 0, detail: errorWords(error) }],
				failures: [...failures, { reading: workers, error }],
			};
		}
		const present = new Set(sessions);
		for (const kept of this.#kept.keys()) if (!present.has(kept)) this.#kept.delete(kept);

		const unread: ReadFailure[] = [];
		for (const session of sessions) {
			signal?.throwIfAborted();
			const path = join(workers, session, "store.sqlite");
			try {
				await this.#readSession(session, path, signal);
			} catch (error) {
				signal?.throwIfAborted();
				unread.push({ reading: path, error });
			}
		}
		if (unread.length > 0) {
			failures.push(...unread);
			const what = unread.length === sessions.length ? "all" : "some";
			problems.push({ what, count: unread.length, detail: errorWords(unread[0]?.error) });
		}

		const answers = [...this.#kept.values()].flatMap((kept) =>
			kept.answers.map((answer) => ({ ...answer, folder: folders?.get(answer.session) ?? "" })),
		);
		return { answers, problems, failures };
	}

	/** Reads `session`'s entries after the last one kept, unless its files haven't changed. */
	async #readSession(session: string, path: string, signal: AbortSignal | undefined): Promise<void> {
		const [main, log] = await Promise.all([stampOf(path), stampOf(`${path}-wal`)]);
		// A session that has just been made has no store yet.
		if (main === "") return;
		const stamp = `${main}|${log}`;
		const kept = this.#kept.get(session) ?? { stamp: "", through: 0, answers: [] };
		if (kept.stamp === stamp) return;
		const read: KeptSession["answers"] = [];
		let { through } = kept;
		const store = openStore(path, log);
		try {
			const next = store.prepare(ANSWERS);
			for (;;) {
				const rows = next.all(through);
				for (const row of rows) {
					const answer = this.#answer(session, row);
					if (answer !== undefined) read.push(answer);
				}
				through = numberOrZero(rows.at(-1)?.id) || through;
				// SQLite reads on the server's own thread: let its other work in between.
				await nextTurn();
				signal?.throwIfAborted();
				if (rows.length < SLICE) break;
			}
		} finally {
			store.close();
		}
		this.#kept.set(session, { stamp, through, answers: [...kept.answers, ...read] });
	}

	/** The answer an entry holds; `undefined`: it is none, or was stopped before the model said anything. */
	#answer(session: string, row: Readonly<Record<string, unknown>>): KeptSession["answers"][number] | undefined {
		if (row.kind !== "pi.assistant" || row.total === 0) return undefined;
		const { provider, model, at, total } = row;
		if (
			typeof provider !== "string" ||
			typeof model !== "string" ||
			typeof at !== "number" ||
			typeof total !== "number"
		)
			throw new Error("An answer has no provider, model, time or token count where they used to be.");
		const cached = numberOrZero(row.cached);
		const use = {
			input: numberOrZero(row.input),
			output: numberOrZero(row.output),
			cacheRead: cached,
			cacheWrite: numberOrZero(row.written),
			cacheWrite1h: numberOrZero(row.written1h),
		};
		// Not `total`: some providers put the context's size there, on every step of a turn, and the turn's use on its last.
		const tokens = use.input + use.output + use.cacheRead + use.cacheWrite;
		const value = numberOrZero(row.value) || this.#priceOf(model, use);
		return { session, provider, model, at, tokens, cached, value };
	}

	/** Every session the server knows, with its folder as the page names it; `""` for one without a location. */
	async #folders(path: string): Promise<Map<string, string>> {
		const log = await stampOf(`${path}-wal`);
		const store = openStore(path, log);
		let rows: ReturnType<ReturnType<DatabaseSync["prepare"]>["all"]>;
		try {
			rows = store.prepare(FOLDERS).all();
		} finally {
			store.close();
		}
		return new Map(
			rows.flatMap(({ session, folder }) =>
				typeof session === "string"
					? [[session, typeof folder === "string" ? this.#named(session, folder) : ""] as const]
					: [],
			),
		);
	}

	/** `folder` from the home folder on; `""` for the scratch folder Pi Roam made for `session` alone. */
	#named(session: string, folder: string): string {
		if (folder.endsWith(session)) return "";
		if (folder === this.#home) return "~";
		return folder.startsWith(`${this.#home}/`) ? `~${folder.slice(this.#home.length)}` : folder;
	}
}

/** Whether a file call failed because there is no such file or folder. */
function isMissing(error: unknown): boolean {
	// Node's file calls reject with its own errors, which carry a code.
	return (error as NodeJS.ErrnoException).code === "ENOENT";
}

/** Its size and time of change; `""` when there is no such file. */
async function stampOf(path: string): Promise<string> {
	try {
		const { size, mtimeMs } = await stat(path);
		return size === 0 ? "" : `${size}:${mtimeMs}`;
	} catch (error) {
		if (isMissing(error)) return "";
		throw error;
	}
}

/** Opens the store at `path` to read, `log` being its write-ahead log's stamp. */
function openStore(path: string, log: string): DatabaseSync {
	return log === "" ? openRestingStore(path) : openStoreReadOnly(path);
}

/** A write is refused; a store in use is waited for. */
const READ_ONLY = { readOnly: true, timeout: 500 };

/**
 * Opens a store at rest to read; a write on it is refused. It has no write-ahead log, and SQLite would want to make its
 * files to open it, so it is opened as one that doesn't change.
 */
export function openRestingStore(path: string): DatabaseSync {
	const url = pathToFileURL(path);
	url.searchParams.set("immutable", "1");
	return new DatabaseSync(url, READ_ONLY);
}

/** Opens a store in use to read; a write on it is refused. */
export function openStoreReadOnly(path: string): DatabaseSync {
	return new DatabaseSync(path, READ_ONLY);
}

/** A figure of a stored entry; one it doesn't have counts nothing. */
function numberOrZero(value: unknown): number {
	return typeof value === "number" ? value : 0;
}
