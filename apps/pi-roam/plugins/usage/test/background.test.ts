// What keeps the page quick and whole: reads outlive who asked, share, and end at their limit; the last value comes back
// from disk, and a broken file is none.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import {
	arr,
	BACKGROUND_CONTEXT,
	type Ctx,
	num,
	obj,
	type PiRoamPrincipal,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { BackgroundReads } from "../background-reads.server.ts";
import { SavedValue } from "../saved-value.server.ts";

const asked = () => {
	const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
	return { ctx: context as Ctx<PiRoamPrincipal>, leave: () => cancel() };
};

test("a read goes on when who asked leaves, and the next one to ask gets it", async () => {
	const reads = new BackgroundReads(1000);
	const server = asked();
	void reads.live(server.ctx);
	let done = 0;
	const failures: unknown[] = [];
	const read = {
		read: async (ctx: Ctx<PiRoamPrincipal>) => {
			await sleep(60);
			ctx.abortSignal?.throwIfAborted();
			done++;
		},
		failed: (error: unknown) => void failures.push(error),
	};
	const phone = asked();
	const first = reads.run("a", read, phone.ctx);
	phone.leave();
	await assert.rejects(first);
	await reads.run("a", read, asked().ctx);
	assert.deepEqual([done, failures], [1, []], "one read, finished");
	server.leave();
});

test("a read that hangs fails at the limit, and the next one runs", async () => {
	const reads = new BackgroundReads(30);
	const failures: string[] = [];
	const failed = (error: unknown) => void failures.push(String(error));
	await reads.run("a", { read: () => new Promise(() => {}), failed }, asked().ctx);
	assert.match(failures[0] ?? "", /No answer within/);
	let ran = false;
	const read = async () => {
		ran = true;
	};
	await reads.run("a", { read, failed }, asked().ctx);
	assert.ok(ran);
});

test("the last value comes back from disk; a broken or older file is none", async () => {
	const folder = await mkdtemp(join(tmpdir(), "provider-stats-"));
	const path = join(folder, "deep", "value.json");
	const schema = arr(obj({ at: num() }));
	const saved = new SavedValue(path, schema);
	assert.equal(await saved.read(), undefined);
	await Promise.all([saved.write([{ at: 1 }]), saved.write([{ at: 2 }])]);
	assert.deepEqual(await new SavedValue(path, schema).read(), [{ at: 2 }]);
	assert.deepEqual(await readdir(join(folder, "deep")), ["value.json"]);
	await writeFile(path, '[{"at":');
	assert.equal(await saved.read(), undefined);
	await writeFile(path, '[{"when":1}]');
	assert.equal(await saved.read(), undefined);
	await rm(folder, { recursive: true });
});
