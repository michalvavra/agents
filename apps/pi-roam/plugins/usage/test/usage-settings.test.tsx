// The Usage thing's part of its Settings face, on a real server. The sidebar circle's setting: the choice is the server's,
// only the figures are the case's own, and the sidebar's ring stands beside it, as on a Pi's page. The model preferences,
// with subscriptions and models of nobody's: off until turned on, moved by drag, by menu and by keyboard, and narrowed to
// some models.
// roam-test: plugins test-plugins/acme-models
// roam-test: server shared/page-server.ts

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochNow, idOf, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { waitFor, within } from "@testing-library/dom";
import { UsageOverviewKind } from "../contract.ts";
import { LimitLink } from "../sidebar-link.tsx";
import { usageLimit } from "../sources.ts";
import { SETTINGS_READ, UsageSettings } from "../usage-settings.tsx";
import { PLAN } from "./held-usage.ts";

const checkedAt = epochNow();
const SNAPSHOT = {
	reports: [
		{ id: "claude-code", title: "Claude Code", ...PLAN, windows: [usageLimit("Claude", 168, 11)], checkedAt },
		{ id: "acme", title: "Acme", ...PLAN, windows: [usageLimit("Acme", 5, 64)], checkedAt },
	],
	checkedAt,
};
const NO_ROUTE = { value: undefined, inner: [], go: () => {}, replace: () => {} };
const THINGS = { kind: UsageOverviewKind } as const;

function SettingsAndSidebar({ readOnly }: { readonly readOnly: boolean }) {
	const things = useThings(PI_WORKSPACE, THINGS);
	const row = things.kind === "ready" ? things.rows[0] : undefined;
	const thing = row && idOf(UsageOverviewKind, row);
	const hold = useThing(UsageOverviewKind, PI_WORKSPACE, thing, SETTINGS_READ);
	if (hold.kind !== "ready" || thing === undefined) return null;
	const data = { ...hold.held.data, snapshot: SNAPSHOT };
	return (
		<>
			<UsageSettings
				held={{ ...hold.held, data }}
				kept={null}
				readOnly={readOnly}
				route={NO_ROUTE}
				thing={thing}
				workspace={PI_WORKSPACE}
			/>
			<LimitLink chosen={data.sidebarLimit} manage={undefined} snapshot={SNAPSHOT} />
		</>
	);
}

const ring = (page: ComponentPage, name: string) => page.screen.findByRole("img", { name });

describe("the sidebar circle's setting", () => {
	it("is Claude's week by default, and a change reaches the ring", async () => {
		const page = await componentPage({ as: "owner" });
		page.render(<SettingsAndSidebar readOnly={false} />);
		await ring(page, "Claude, week: 11% used");
		await page.screen.findByText("How much of this limit is used");
		const setting = page.screen.getByRole("combobox", { name: "Sidebar circle Claude, week" });
		await page.user.click(setting);
		const options = (await page.screen.findAllByRole("option")).map((option) => option.textContent);
		assert.deepEqual(options, ["Most used limit", "Claude, week", "Acme, 5h"]);
		await page.user.click(page.screen.getByRole("option", { name: "Acme, 5h" }));
		assert.equal((await ring(page, "Acme, 5h: 64% used")).textContent, "64");
		await page.screen.findByRole("combobox", { name: "Sidebar circle Acme, 5h" });
	});

	it("is only read where the face is read-only", async () => {
		const page = await componentPage({ as: "owner" });
		page.render(<SettingsAndSidebar readOnly />);
		await ring(page, "Claude, week: 11% used");
		await page.screen.findByText("Claude, week");
		assert.equal(page.screen.queryByRole("combobox"), null);
	});

	it("is only read by someone who may not change it", async () => {
		const page = await componentPage({ as: "outsider" });
		const by = { kind: "person", person: page.person } as const;
		await page.things.setRole({ workspace: page.pi, party: by, role: "participant", source: by, by });
		page.render(<SettingsAndSidebar readOnly={false} />);
		await ring(page, "Claude, week: 11% used");
		await page.screen.findByText("Claude, week");
		assert.equal(page.screen.queryByRole("combobox"), null);
	});
});

function Settings({ readOnly = false }: { readonly readOnly?: boolean }) {
	const things = useThings(PI_WORKSPACE, THINGS);
	const row = things.kind === "ready" ? things.rows[0] : undefined;
	const thing = row && idOf(UsageOverviewKind, row);
	const hold = useThing(UsageOverviewKind, PI_WORKSPACE, thing, SETTINGS_READ);
	if (hold.kind !== "ready" || thing === undefined) return null;
	return (
		<UsageSettings
			held={hold.held}
			kept={null}
			readOnly={readOnly}
			route={NO_ROUTE}
			thing={thing}
			workspace={PI_WORKSPACE}
		/>
	);
}

const theSwitch = (page: ComponentPage) => page.screen.findByRole("switch", { name: /Suggest models to agents/ });
/** A row's button, named by all the row says. */
const rowOf = (page: ComponentPage, name: string) => page.screen.findByRole("button", { name: new RegExp(`^${name}`) });
const tier = (page: ComponentPage, name: string) => page.screen.getByRole("region", { name });
/** The names of the rows in a tier, in their order. */
const namesIn = (page: ComponentPage, name: string) =>
	["Acme Plan", "Duo Left", "Duo Right", "Acme Cloud"]
		.flatMap((row) => {
			const at = tier(page, name).textContent?.indexOf(row) ?? -1;
			return at < 0 ? [] : [[at, row] as const];
		})
		.sort(([a], [b]) => a - b)
		.map(([, row]) => row);
const USE = "Use";
const ASK = "Ask me first";
const AVOID = "Avoid";

/** The Settings face as the owner sees it, the preferences turned on and the figures read. */
async function openedList(): Promise<ComponentPage> {
	const page = await componentPage({ as: "owner" });
	page.render(<Settings />);
	await page.user.click(await theSwitch(page));
	await page.screen.findByText(/^71% left · Acme, week/);
	await page.loaded();
	return page;
}

/** Picks `item` in the menu of the row `name`. */
async function pickInMenu(page: ComponentPage, name: string, item: string): Promise<void> {
	await page.user.click(page.screen.getByRole("button", { name: `Actions for ${name}` }));
	await page.user.click(await page.screen.findByRole("menuitem", { name: item }));
}

describe("the model preferences", () => {
	it("are a switch that is off; on, they list every limit group, and off again they keep the order", async () => {
		const page = await componentPage({ as: "owner" });
		page.render(<Settings />);
		const toggle = await theSwitch(page);
		await page.loaded();
		assert.equal(toggle.getAttribute("aria-checked"), "false");
		assert.equal(page.screen.queryByRole("region", { name: USE }), null);
		await page.user.click(toggle);
		await page.screen.findByRole("region", { name: USE });
		assert.deepEqual(namesIn(page, USE), ["Acme Plan", "Duo Left", "Duo Right"]);
		assert.deepEqual(namesIn(page, ASK), ["Acme Cloud"]);
		await pickInMenu(page, "Acme Plan", "Move down");
		await waitFor(() => assert.deepEqual(namesIn(page, USE), ["Duo Left", "Acme Plan", "Duo Right"]));
		await page.user.click(toggle);
		await waitFor(() => assert.equal(page.screen.queryByRole("region", { name: USE }), null));
		await page.user.click(toggle);
		await page.screen.findByRole("region", { name: USE });
		assert.deepEqual(namesIn(page, USE), ["Duo Left", "Acme Plan", "Duo Right"]);
	});

	it("say of each its plan, how it is paid for, and what is left of its tightest limit or its credit", async () => {
		const page = await openedList();
		const plan = await rowOf(page, "Acme Plan");
		assert.match(plan.textContent ?? "", /^Acme PlanMax71% left · Acme, week\u00a0· resets in 3d \dh.*All models$/);
		assert.match((await rowOf(page, "Duo Right")).textContent ?? "", /0% left · Right, week/);
		const cloud = await rowOf(page, "Acme Cloud");
		assert.match(cloud.textContent ?? "", /^Acme Cloud\$28\.45 left/);
		const labels = [...document.querySelectorAll<HTMLElement>("[data-billing]")];
		assert.deepEqual(
			labels.map(({ textContent }) => textContent),
			["SUBSubscription", "SUBSubscription", "SUBSubscription", "APIPay per use"],
		);
		const boxes = labels.map((label) => label.getBoundingClientRect());
		for (const { left, width, height } of boxes)
			assert.deepEqual([left, width, height], [boxes[0]?.left, boxes[0]?.width, boxes[0]?.height]);
	});

	it("warn that agents spend money by themselves once pay per use is to use", async () => {
		const page = await openedList();
		assert.equal(page.screen.queryByText("Agents can spend this without asking"), null);
		await pickInMenu(page, "Acme Cloud", USE);
		await page.screen.findByText("Agents can spend this without asking");
		assert.deepEqual(namesIn(page, USE), ["Acme Plan", "Duo Left", "Duo Right", "Acme Cloud"]);
	});
});

describe("moving a row", () => {
	it("goes by keyboard step after step, the focus staying on its menu, also in another tier", async () => {
		const page = await openedList();
		const menuOf = () => page.screen.getByRole("button", { name: "Actions for Duo Right" });
		menuOf().focus();
		for (const names of [
			["Acme Plan", "Duo Right", "Duo Left"],
			["Duo Right", "Acme Plan", "Duo Left"],
		]) {
			await page.user.keyboard("{Enter}");
			await page.screen.findByRole("menuitem", { name: "Move up" });
			await waitFor(() => assert.equal(document.activeElement?.textContent, "Move up"));
			await page.user.keyboard("{Enter}");
			await waitFor(() => assert.deepEqual(namesIn(page, USE), names));
			await waitFor(() => assert.equal(document.activeElement, menuOf()));
			await waitFor(() => assert.equal(page.screen.queryByRole("menu"), null));
		}
		await pickInMenu(page, "Duo Right", AVOID);
		await waitFor(() => assert.deepEqual(namesIn(page, AVOID), ["Duo Right"]));
		await waitFor(() => assert.equal(document.activeElement, menuOf()));
	});

	it("goes by its grip, within a tier and into an empty one, and stays where it was on Escape", async () => {
		const page = await openedList();
		const gripOf = async (name: string) =>
			(await rowOf(page, name)).parentElement!.querySelector<HTMLElement>("[data-preference-grip]")!;
		const middleOf = (element: Element, share = 0.5) => {
			const { left, top, width, height } = element.getBoundingClientRect();
			return { x: left + width / 2, y: top + height * share };
		};
		await page.user.mouse.move(await gripOf("Duo Right"));
		await page.user.mouse.down();
		await page.user.mouse.move(middleOf(await rowOf(page, "Acme Plan"), 0.25));
		await waitFor(() =>
			assert.ok(tier(page, USE).querySelector("li[data-drop]")?.textContent?.startsWith("Acme Plan")),
		);
		await page.user.mouse.up();
		await waitFor(() => assert.deepEqual(namesIn(page, USE), ["Duo Right", "Acme Plan", "Duo Left"]));

		await page.user.mouse.move(await gripOf("Acme Plan"));
		await page.user.mouse.down();
		await page.user.mouse.move(middleOf(tier(page, AVOID)));
		await waitFor(() => assert.ok(tier(page, AVOID).querySelector("ul[data-drop]")));
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.equal(tier(page, AVOID).querySelector("ul[data-drop]"), null));
		await page.user.mouse.up();
		await page.loaded();
		assert.deepEqual(namesIn(page, USE), ["Duo Right", "Acme Plan", "Duo Left"]);

		await page.user.mouse.move(await gripOf("Acme Plan"));
		await page.user.mouse.down();
		await page.user.mouse.move(middleOf(tier(page, AVOID)));
		await waitFor(() => assert.ok(tier(page, AVOID).querySelector("ul[data-drop]")));
		await page.user.mouse.up();
		await waitFor(() => assert.deepEqual(namesIn(page, AVOID), ["Acme Plan"]));
		assert.deepEqual(namesIn(page, USE), ["Duo Right", "Duo Left"]);
	});
});

describe("a row's models", () => {
	const box = (page: ComponentPage, name: string) => page.screen.findByRole("checkbox", { name });
	const boxes = (page: ComponentPage) =>
		page.screen.getAllByRole("checkbox").map((each) => {
			const label = document.getElementById(each.getAttribute("aria-labelledby") ?? "")?.textContent;
			return `${label}${each.getAttribute("aria-checked") === "true" ? " ✓" : ""}`;
		});

	it("are all, or those chosen by the family and one by one, with their prices; a search finds them", async () => {
		const page = await openedList();
		const row = await rowOf(page, "Acme Cloud");
		await page.user.click(row);
		assert.equal(row.getAttribute("aria-expanded"), "true");
		await page.user.click(await page.screen.findByRole("button", { name: "Choose models" }));
		await within(row).findByText("None selected");
		await page.screen.findByText("$0.0525 / $0.20 per 1M");
		assert.equal((await page.screen.findByRole("button", { name: "All (4)" })).getAttribute("aria-pressed"), "true");
		assert.equal(document.activeElement?.textContent, "Use all", "the button changed under the focus");
		await page.user.click(await box(page, "All DeepSeek models"));
		await waitFor(async () => assert.equal((await box(page, "DeepSeek V4")).getAttribute("aria-checked"), "true"));
		assert.ok((await box(page, "DeepSeek V4")).hasAttribute("data-disabled"), "its family stands for it");
		await page.user.type(page.screen.getByPlaceholderText("Search models"), "kim");
		await waitFor(() => assert.deepEqual(boxes(page), ["All Kimi models", "Kimi K3"]));
		await page.user.click(await box(page, "Kimi K3"));
		await within(row).findByText("DeepSeek, 1 model");
		await page.user.type(page.screen.getByPlaceholderText("Search models"), "zzz");
		await page.screen.findByText("No models found");
		await page.user.click(page.screen.getByRole("button", { name: "Selected (3)" }));
		await waitFor(() => assert.deepEqual(boxes(page), ["All DeepSeek models ✓", "Kimi K3 ✓"]));
	});

	it("open on those selected, and keep one let go of in its place, unchecked, until the row opens again", async () => {
		const page = await openedList();
		const row = await rowOf(page, "Acme Cloud");
		await page.user.click(row);
		await page.user.click(await page.screen.findByRole("button", { name: "Choose models" }));
		for (const name of ["Claude Opus 5.5", "DeepSeek V4", "Kimi K3"]) await page.user.click(await box(page, name));
		await within(row).findByText("3 models");
		await page.user.click(row);
		await page.user.click(row);
		await waitFor(() => assert.deepEqual(boxes(page), ["Claude Opus 5.5 ✓", "DeepSeek V4 ✓", "Kimi K3 ✓"]));
		const first = await box(page, "Claude Opus 5.5");
		const below = (await box(page, "DeepSeek V4")).getBoundingClientRect().top;
		await page.user.click(first);
		await within(row).findByText("2 models");
		assert.deepEqual(boxes(page), ["Claude Opus 5.5", "DeepSeek V4 ✓", "Kimi K3 ✓"]);
		assert.equal((await box(page, "DeepSeek V4")).getBoundingClientRect().top, below, "nothing moved");
		assert.equal(document.activeElement, first);
		await page.user.click(await box(page, "DeepSeek V4"));
		await page.user.click(await box(page, "Kimi K3"));
		await within(row).findByText("None selected");
		await page.user.click(row);
		await page.user.click(row);
		await page.screen.findByRole("button", { name: "All (4)", pressed: true });
		await page.user.click(page.screen.getByRole("button", { name: "Selected (0)" }));
		assert.equal((await page.screen.findAllByText("None selected")).length, 2, "the row and its list say so");
	});

	it("keep what was selected while all are used", async () => {
		const page = await openedList();
		const row = await rowOf(page, "Acme Cloud");
		await page.user.click(row);
		await page.user.click(await page.screen.findByRole("button", { name: "Choose models" }));
		await page.user.click(await box(page, "Kimi K3"));
		await within(row).findByText("1 model");
		await page.user.click(page.screen.getByRole("button", { name: "Use all" }));
		await within(row).findByText("All models");
		assert.equal(page.screen.queryByRole("checkbox"), null);
		await page.user.click(await page.screen.findByRole("button", { name: "Choose models" }));
		await waitFor(() => assert.deepEqual(boxes(page), ["Kimi K3 ✓"]));
	});
});

describe("what the preferences are for", () => {
	it("is said behind an icon, by a press and by a key, and goes on Escape", async () => {
		const page = await openedList();
		const text = "Agents ask which models to use, in your order and by remaining limits.";
		assert.equal(page.screen.queryByText(text), null);
		const icon = page.screen.getByRole("button", { name: "About model preferences" });
		await page.user.click(icon);
		await page.screen.findByText(text);
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.equal(page.screen.queryByText(text), null));
		await waitFor(() => assert.equal(document.activeElement, icon));
		await page.user.keyboard("{Enter}");
		await page.screen.findByText(text);
	});
});

describe("someone who may not change them", () => {
	it("sees the order, and nothing to move or switch", async () => {
		const page = await openedList();
		page.render(<Settings readOnly />);
		await page.loaded();
		assert.deepEqual(namesIn(page, USE), ["Acme Plan", "Duo Left", "Duo Right"]);
		assert.equal(page.screen.queryByRole("button", { name: /^Actions for/ }), null);
		assert.equal(document.querySelector("[data-preference-grip]"), null);
		assert.ok((await theSwitch(page)).hasAttribute("data-disabled"));
	});

	it("is an Editor too: what agents may spend is an Admin's to say", async () => {
		const page = await componentPage({ as: "outsider" });
		const by = { kind: "person", person: page.person } as const;
		await page.things.setRole({ workspace: page.pi, party: by, role: "editor", source: by, by });
		page.render(<Settings />);
		assert.ok((await theSwitch(page)).hasAttribute("data-disabled"));
		await page.screen.findByRole("combobox", { name: /Sidebar circle/ });
	});
});
