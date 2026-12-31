// The preferences' list with rules handed in, for what a server can't be made to do at will: a change that comes while
// a row is dragged or another change is on its way, a change that is refused, and a catalog that shrank.
// roam-test: plugins test-plugins/acme-models
// roam-test: server shared/page-server.ts

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochNow, type KindName } from "@earendil-works/pi-roam/v1";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import type { PreferenceEdit, PreferenceRule, UsageReport } from "../contract.ts";
import type { EditPreferences } from "../model-preferences.ts";
import { PreferenceList } from "../preference-list.tsx";
import { PreferenceModels } from "../preference-models.tsx";
import { PAID } from "./held-usage.ts";

const rule = (name: string, more: Partial<PreferenceRule> = {}): PreferenceRule => ({
	source: name.toLowerCase(),
	group: "default",
	name,
	tier: "use",
	onlySelected: false,
	families: [],
	models: [],
	...more,
});
const [A, B, C] = [rule("Alpha"), rule("Beta"), rule("Gamma")];
const NO_FIGURES = { reports: [], checkedAt: epochNow() };

const show = (page: ComponentPage, rules: PreferenceRule[], edit?: EditPreferences) =>
	page.render(
		<>
			<PreferenceList edit={edit} preferences={{ enabled: true, rules }} snapshot={NO_FIGURES} />
			<input aria-label="Elsewhere" />
		</>,
	);
const menuOf = (page: ComponentPage, name: string) => page.screen.findByRole("button", { name: `Actions for ${name}` });
async function pickInMenu(page: ComponentPage, name: string, item: string): Promise<void> {
	await page.user.click(await menuOf(page, name));
	await page.user.click(await page.screen.findByRole("menuitem", { name: item }));
	await waitFor(() => assert.equal(page.screen.queryByRole("menu"), null));
}

describe("a row's menu", () => {
	it("takes no focus later on when its move was refused", async () => {
		const page = await componentPage({ as: "owner" });
		show(page, [A, B], async () => false);
		await pickInMenu(page, "Beta", "Move up");
		const elsewhere = page.screen.getByRole("textbox", { name: "Elsewhere" });
		await page.user.click(elsewhere);
		show(page, [A, B, C], async () => false);
		await menuOf(page, "Gamma");
		assert.equal(document.activeElement, elsewhere);
	});

	it("gets the focus back once its own move is made, whatever changed before", async () => {
		const page = await componentPage({ as: "owner" });
		const made = Promise.withResolvers<boolean>();
		const edit = () => made.promise;
		show(page, [A, B], edit);
		await pickInMenu(page, "Beta", "Avoid");
		show(page, [A, B, C], edit);
		await menuOf(page, "Gamma");
		show(page, [A, C, { ...B, tier: "avoid" }], edit);
		// Drawn anew in its tier: the focus it had is gone.
		const avoided = page.screen.getByRole("region", { name: "Avoid" });
		await waitFor(() => assert.match(avoided.textContent ?? "", /Beta/));
		await waitFor(() => assert.equal(document.activeElement, document.body));
		made.resolve(true);
		await waitFor(async () => assert.equal(document.activeElement, await menuOf(page, "Beta")));
	});
});

describe("the focus after a move that takes long", () => {
	it("stays where the person has gone meanwhile: in the menu opened again, or elsewhere", async () => {
		const page = await componentPage({ as: "owner" });
		const answers: ((isMade: boolean) => void)[] = [];
		const edit = () => new Promise<boolean>((resolve) => void answers.push(resolve));
		const settled = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		show(page, [A, B, C], edit);
		await pickInMenu(page, "Gamma", "Move up");
		show(page, [A, C, B], edit);
		// Drawn where it went, or the press would land on what was there.
		const drawn = (order: RegExp) =>
			waitFor(() => assert.match(page.screen.getByRole("region", { name: "Use" }).textContent ?? "", order));
		await drawn(/Alpha.*Gamma.*Beta/);
		await page.user.click(await menuOf(page, "Gamma"));
		const item = await page.screen.findByRole("menuitem", { name: "Move up" });
		await page.user.keyboard("{ArrowDown}");
		await waitFor(() => assert.ok(item.closest("[role=menu]")?.contains(document.activeElement)));
		const { activeElement } = document;
		answers[0]?.(true);
		await settled();
		assert.equal(document.activeElement, activeElement);
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.equal(page.screen.queryByRole("menu"), null));

		await pickInMenu(page, "Gamma", "Avoid");
		const elsewhere = page.screen.getByRole("textbox", { name: "Elsewhere" });
		await page.user.click(elsewhere);
		show(page, [A, B, { ...C, tier: "avoid" }], edit);
		await drawn(/Alpha.*Beta(?!.*Gamma)/);
		answers[1]?.(true);
		await settled();
		assert.equal(document.activeElement, elsewhere);
	});
});

describe("a dragged row", () => {
	it("lands before a row that came while it was dragged", async () => {
		const page = await componentPage({ as: "owner" });
		const edits: PreferenceEdit[] = [];
		const edit: EditPreferences = async (each) => {
			edits.push(each);
			return true;
		};
		show(page, [A, B], edit);
		const rowOf = async (name: string) => (await menuOf(page, name)).closest("[data-preference-row]")!;
		await page.user.mouse.move((await rowOf("Alpha")).querySelector("[data-preference-grip]")!);
		await page.user.mouse.down();
		show(page, [A, B, C], edit);
		const { left, top, height } = (await rowOf("Gamma")).getBoundingClientRect();
		await page.user.mouse.move({ x: left + 5, y: top + height / 4 });
		await waitFor(() => assert.match(document.querySelector("li[data-drop]")?.textContent ?? "", /^Gamma/));
		await page.user.mouse.up();
		await waitFor(() => assert.equal(edits.length, 1));
		const before = { source: "gamma", group: "default" };
		assert.deepEqual(edits, [{ kind: "move", source: "alpha", group: "default", tier: "use", before }]);
	});
});

describe("a row's summary", () => {
	it("counts a picked model once, where its family is picked too", async () => {
		const page = await componentPage({ as: "owner" });
		const picked = { onlySelected: true, families: ["deepseek"], models: ["deepseek-v4", "kimi-k3"] };
		show(page, [
			{ ...A, ...picked },
			{ ...B, ...picked, models: ["deepseek-v4"] },
		]);
		assert.match(
			(await page.screen.findByRole("button", { name: /^Alpha/ })).textContent ?? "",
			/DeepSeek, 1 model$/,
		);
		assert.match((await page.screen.findByRole("button", { name: /^Beta/ })).textContent ?? "", /DeepSeek$/);
	});
});

describe("a row's models", () => {
	const CLOUD = rule("Cloud", { onlySelected: true, families: ["deepseek"] });
	/** Of the test provider's models only the DeepSeek ones. */
	const REPORT: UsageReport = {
		id: "cloud",
		title: "Cloud",
		...PAID,
		// The brand is made here: the kind of `test-plugins/acme-models`.
		providerKind: "acme.models.provider" as KindName,
		limitGroups: [{ key: "default", modelPrefixes: ["deepseek"] }],
		windows: [],
		checkedAt: epochNow(),
	};

	it("let go of a picked family also when it is the only one left", async () => {
		const page = await componentPage({ as: "owner" });
		const edits: PreferenceEdit[] = [];
		const edit: EditPreferences = async (each) => {
			edits.push(each);
			return true;
		};
		page.render(<PreferenceModels edit={edit} report={REPORT} rule={CLOUD} />);
		await page.user.click(await page.screen.findByRole("button", { name: "All (2)" }));
		await page.user.click(await page.screen.findByRole("checkbox", { name: "All DeepSeek models" }));
		await waitFor(() =>
			assert.deepEqual(edits, [
				{ kind: "family", source: "cloud", group: "default", family: "deepseek", on: false },
			]),
		);
		page.render(<PreferenceModels edit={edit} key="again" report={REPORT} rule={{ ...CLOUD, families: [] }} />);
		await page.screen.findByRole("button", { name: "All (2)", pressed: true });
		await waitFor(() => assert.equal(page.screen.queryByRole("checkbox", { name: /^All/ }), null));
		await page.screen.findByRole("checkbox", { name: "DeepSeek V4" });
	});

	it("keep one that is no longer offered as it was, let go of among those selected", async () => {
		const page = await componentPage({ as: "owner" });
		const picked = { ...CLOUD, families: [], models: ["deepseek-old", "deepseek-v4"] };
		const edit = async () => true;
		page.render(<PreferenceModels edit={edit} report={REPORT} rule={picked} />);
		await page.screen.findByText("Not offered now");
		const below = await page.screen.findByRole("checkbox", { name: "DeepSeek V4" });
		const { top } = below.getBoundingClientRect();
		page.render(<PreferenceModels edit={edit} report={REPORT} rule={{ ...picked, models: ["deepseek-v4"] }} />);
		const old = page.screen.getByRole("checkbox", { name: "deepseek-old" });
		await waitFor(() => assert.equal(old.getAttribute("aria-checked"), "false"));
		page.screen.getByText("Not offered now");
		assert.equal(below.getBoundingClientRect().top, top, "nothing moved");
	});

	it("say that all are used, or none is selected, to someone who may not change them, with nothing to press", async () => {
		const page = await componentPage({ as: "owner" });
		page.render(<PreferenceModels edit={undefined} report={REPORT} rule={{ ...CLOUD, onlySelected: false }} />);
		await page.screen.findByText("All models");
		assert.equal(page.screen.queryByRole("button"), null);
		page.render(<PreferenceModels edit={undefined} report={REPORT} rule={{ ...CLOUD, families: [] }} />);
		await page.screen.findByText("None selected");
		assert.equal(page.screen.queryByRole("button"), null);
		page.render(<PreferenceModels edit={undefined} report={REPORT} rule={CLOUD} />);
		const family = await page.screen.findByRole("checkbox", { name: "All DeepSeek models" });
		assert.ok(family.hasAttribute("data-disabled"));
		assert.equal(page.screen.queryByRole("button"), null);
	});

	it("say that they can't be shown, instead of loading for ever, to someone with no role in Pi", async () => {
		const page = await componentPage({ as: "outsider" });
		page.render(<PreferenceModels edit={undefined} report={REPORT} rule={CLOUD} />);
		await page.screen.findByText("You have no access to this here.");
	});
});
