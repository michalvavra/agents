// The reader on stores made as Pi Roam 1.12 makes them, at rest and in use, and on ones it can't read.

import "../../../shared/test-home.ts";
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, it } from "node:test";
import { openRestingStore, openStoreReadOnly, SessionReader } from "../session-reader.server.ts";

let data: string;
const open: DatabaseSync[] = [];

beforeEach(async () => {
	data = await mkdtemp(join(tmpdir(), "usage sessions "));
	await mkdir(join(data, "workers"));
	await mkdir(join(data, "server"));
	const server = new DatabaseSync(join(data, "server", "store.sqlite"));
	server.exec(`CREATE TABLE "pi.sessions.store:pi.sessions.agents" ("session" TEXT, "location" TEXT)`);
	const add = server.prepare(`INSERT INTO "pi.sessions.store:pi.sessions.agents" VALUES (?, ?)`);
	add.run("one", JSON.stringify({ folder: "/home/me/code" }));
	add.run("two", JSON.stringify({ folder: "/data/scratch/two" }));
	server.close();
});

afterEach(async () => {
	for (const store of open.splice(0)) store.close();
	await rm(data, { recursive: true });
});

/** Gives the sessions `one` and `two` these locations on the server; `null`: none. */
function locate(one: string | null, two: string | null): void {
	const server = new DatabaseSync(join(data, "server", "store.sqlite"));
	const set = server.prepare(`UPDATE "pi.sessions.store:pi.sessions.agents" SET "location" = ? WHERE "session" = ?`);
	set.run(one, "one");
	set.run(two, "two");
	server.close();
}

/** A session's store, its entries in `table`, open. */
async function session(name: string, table = "pi.harness.durable:entries"): Promise<DatabaseSync> {
	await mkdir(join(data, "workers", name));
	const store = new DatabaseSync(join(data, "workers", name, "store.sqlite"));
	store.exec(`PRAGMA journal_mode = WAL; CREATE TABLE "${table}" ("id" INTEGER PRIMARY KEY, "record" TEXT)`);
	return store;
}

/** Adds entry `id`, an answer, to `store`. */
function answer(store: DatabaseSync, id: number, tokens = 100, price = 0.5): void {
	const message = {
		role: "assistant",
		provider: "claude-code",
		model: "opus",
		timestamp: 1000 + id,
		usage: { input: 10, totalTokens: tokens, cacheRead: 90, cost: { total: price } },
	};
	store
		.prepare(`INSERT INTO "pi.harness.durable:entries" VALUES (?, ?)`)
		.run(id, JSON.stringify({ kind: "pi.assistant", model: [message] }));
}

describe("the session reader", () => {
	it("reads stores at rest and in use, going on where it stopped, and makes no files", async () => {
		const one = await session("one");
		answer(one, 1);
		answer(one, 2, 0);
		one.exec(`INSERT INTO "pi.harness.durable:entries" VALUES (3, '{"kind":"pi.harness.input"}')`);
		one.close();
		const two = await session("two");
		open.push(two);
		answer(two, 1);
		await mkdir(join(data, "workers", "new"));

		const reader = new SessionReader(data, "/home/me", () => 7);
		const first = await reader.read();
		assert.deepEqual([first.problems, first.failures], [[], []]);
		assert.deepEqual(first.answers.map(({ session, folder, at, value }) => [session, folder, at, value]).sort(), [
			["one", "~/code", 1001, 0.5],
			["two", "", 1001, 0.5],
		]);
		assert.deepEqual(await readdir(join(data, "workers", "one")), ["store.sqlite"]);

		answer(two, 2, 100, 0);
		const again = await reader.read();
		assert.equal(again.answers.length, 3);
		assert.equal(again.answers.find(({ at }) => at === 1002)?.value, 7, "one without a price is priced");
		assert.equal((await reader.read()).answers.length, 3);
	});

	it("changes no store and no log, also of a worker that crashed", async () => {
		const rest = await session("one");
		answer(rest, 1);
		rest.close();
		const used = await session("two");
		open.push(used);
		answer(used, 1);
		// A crash leaves the log without its index.
		await mkdir(join(data, "workers", "crashed"));
		for (const file of ["store.sqlite", "store.sqlite-wal"])
			await copyFile(join(data, "workers", "two", file), join(data, "workers", "crashed", file));
		const files = [
			"one/store.sqlite",
			"two/store.sqlite",
			"two/store.sqlite-wal",
			"crashed/store.sqlite",
			"crashed/store.sqlite-wal",
		];
		const bytes = () => Promise.all(files.map((file) => readFile(join(data, "workers", file), "hex")));
		const before = await bytes();
		const { answers, problems } = await new SessionReader(data, "/home/me", () => 7).read();
		assert.deepEqual([answers.length, problems], [3, []]);
		assert.deepEqual(await bytes(), before);
	});

	it("is refused a write, on a store at rest and on one in use", async () => {
		const rest = await session("one");
		rest.close();
		const used = await session("two");
		open.push(used);
		answer(used, 1);
		for (const [name, openStore] of [
			["one", openRestingStore],
			["two", openStoreReadOnly],
		] as const) {
			const store = openStore(join(data, "workers", name, "store.sqlite"));
			open.push(store);
			assert.throws(() => answer(store, 9), /readonly database/, name);
		}
	});

	it("says what it couldn't read and keeps the rest", async () => {
		const one = await session("one");
		answer(one, 1);
		one.close();
		(await session("renamed", "pi.harness.durable:records")).close();
		await mkdir(join(data, "workers", "broken"));
		await writeFile(join(data, "workers", "broken", "store.sqlite"), "not a database, but long enough to look at");
		await rm(join(data, "server", "store.sqlite"));

		const { answers, problems, failures } = await new SessionReader(data, "/home/me", () => 7).read();
		assert.equal(answers.length, 1);
		assert.deepEqual(
			problems.map(({ what, count }) => [what, count]),
			[
				["folders", 0],
				["some", 2],
			],
		);
		assert.equal(failures.length, 3);
		assert.ok(failures.some(({ error }) => /no such table/.test(String(error))));
	});

	it("a changed answer is a failure, not a zero", async () => {
		const one = await session("one");
		one.exec(
			`INSERT INTO "pi.harness.durable:entries" VALUES (1, '{"kind":"pi.assistant","model":[{"model":"opus"}]}')`,
		);
		one.close();
		const { problems } = await new SessionReader(data, "/home/me", () => 7).read();
		assert.equal(problems[0]?.what, "all");
		assert.match(problems[0]?.detail ?? "", /no provider, model, time or token count/);
	});

	it("no sessions folder is a problem, not a crash", async () => {
		await rm(join(data, "workers"), { recursive: true });
		assert.equal((await new SessionReader(data, "/home/me", () => 7).read()).problems[0]?.what, "all");
	});

	it("counts sessions without a location, all of them or some, as ones without a folder", async () => {
		for (const name of ["one", "two"]) {
			const store = await session(name);
			answer(store, 1);
			store.close();
		}
		const folders = async () => {
			const { answers, problems, failures } = await new SessionReader(data, "/home/me", () => 7).read();
			assert.deepEqual([problems, failures], [[], []]);
			return answers.map(({ session, folder }) => [session, folder]).sort();
		};
		const none = [
			["one", ""],
			["two", ""],
		];
		locate(null, null);
		assert.deepEqual(await folders(), none, "no location at all");
		locate("null", "null");
		assert.deepEqual(await folders(), none, "a location stored as JSON's null");
		locate(JSON.stringify({ folder: "/home/me/code" }), null);
		assert.deepEqual(await folders(), [
			["one", "~/code"],
			["two", ""],
		]);
	});

	it("reads a store of a session the server lists no more", async () => {
		const one = await session("one");
		answer(one, 1);
		one.close();
		const server = new DatabaseSync(join(data, "server", "store.sqlite"));
		server.exec(`DELETE FROM "pi.sessions.store:pi.sessions.agents"`);
		server.close();
		const { answers, problems } = await new SessionReader(data, "/home/me", () => 7).read();
		assert.deepEqual([answers.map(({ folder }) => folder), problems], [[""], []]);
	});

	it("a Pi without sessions yet has no problem, with or without the workers' folder", async () => {
		const server = new DatabaseSync(join(data, "server", "store.sqlite"));
		server.exec(`DELETE FROM "pi.sessions.store:pi.sessions.agents"`);
		server.close();
		const nothing = { answers: [], problems: [], failures: [] };
		assert.deepEqual(await new SessionReader(data, "/home/me", () => 7).read(), nothing);
		await rm(join(data, "workers"), { recursive: true });
		assert.deepEqual(await new SessionReader(data, "/home/me", () => 7).read(), nothing);
	});
});
