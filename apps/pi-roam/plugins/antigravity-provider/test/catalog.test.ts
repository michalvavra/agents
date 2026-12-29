import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkAgy } from "../antigravity/agy-cli.ts";
import { agyModelDefinition, parseAgyModels } from "../antigravity/agy-models.ts";
import { INITIAL_STATE, nextCatalogState } from "../antigravity-catalog.server.ts";

const fake = fileURLToPath(new URL("fake-agy.mjs", import.meta.url));
const env = (mode = "") => ({ ...process.env, PI_ANTIGRAVITY_COMMAND: fake, FAKE_AGY: mode });

test("puts a model's thinking levels together", () => {
	const models = parseAgyModels(
		"Fetching…\ngemini-x-high\tGemini X (High)\ngemini-x-low\tGemini X (Low)\nsolo\tSolo (Beta)\n",
	);
	assert.deepEqual(models, [
		{ id: "gemini-x", name: "Gemini X", levels: ["low", "high"] },
		{ id: "solo", name: "Solo (Beta)", levels: [] },
	]);
	const [levelled, solo] = models.map(agyModelDefinition);
	assert.equal(levelled?.thinkingLevelMap?.high, "high");
	assert.equal(levelled?.thinkingLevelMap?.medium, null);
	assert.equal(levelled?.thinkingLevelMap?.off, null);
	assert.equal(solo?.reasoning, false);
});

test("tells a logged-out CLI from a failing and a missing one", async () => {
	const ready = await checkAgy(env());
	assert.deepEqual([ready.listed, ready.version, ready.models.length], [true, "9.9.9", 2]);
	assert.deepEqual([ready.command, ready.account, ready.plan], [fake, "ann@example.com", "Google AI Pro"]);
	const out = await checkAgy(env("logged-out"));
	assert.deepEqual([out.available, out.loggedIn], [true, false]);
	const broken = await checkAgy(env("broken"));
	assert.deepEqual([broken.loggedIn, broken.listed, broken.detail], [true, false, "network down"]);
	const missing = await checkAgy({ PI_ANTIGRAVITY_COMMAND: "/nowhere/agy" });
	assert.equal(missing.available, false);

	const listed = nextCatalogState(INITIAL_STATE, ready);
	assert.equal(nextCatalogState(listed, broken).models.length, 2, "a failure keeps the models");
	assert.equal(nextCatalogState(listed, out).models.length, 0, "a logout drops them");
});
