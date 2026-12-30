// The Subscriptions section: a provider's own refresh, a failure beside the last good figures, and figures read again
// only when they are old.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type EpochMs, epochNow, NO_TIME } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { FRESH_FIGURES_MS, type UsageReport } from "../contract.ts";
import { usageLimit } from "../sources.ts";
import { SubscriptionsSection } from "../subscriptions-section.tsx";
import { heldUsage, PAID, PLAN } from "./held-usage.ts";

const now = epochNow();
const RADIUS: UsageReport = {
	id: "radius",
	title: "Radius",
	...PAID,
	windows: [],
	credit: { remaining: 28.45, currency: "USD" },
	checkedAt: now,
};
const ACME: UsageReport = {
	id: "acme",
	title: "Acme",
	...PLAN,
	manageUrl: "https://acme.example/usage",
	windows: [usageLimit("Acme", 168, 10)],
	checkedAt: now,
};

describe("a subscription", () => {
	it("shows a failure beside its last figures, and refreshes alone", async () => {
		const page = await componentPage({ as: "owner" });
		const asked: unknown[] = [];
		page.render(<SubscriptionsSection held={heldUsage([RADIUS, { ...ACME, error: "It answered 503." }], asked)} />);
		await page.screen.findByText("$28.45 left");
		await page.screen.findByText("10%");
		await page.user.click(page.screen.getByRole("button", { name: /Couldn't refresh/ }));
		await page.screen.findByText("It answered 503.");
		await page.user.click(page.screen.getByRole("button", { name: "Refresh Acme" }));
		await waitFor(() => assert.deepEqual(asked, [{ source: "acme" }]));
		const manage = page.screen.getByRole("link", { name: "Manage Acme" });
		assert.equal(manage.getAttribute("href"), "https://acme.example/usage");
		assert.equal(manage.getAttribute("target"), "_blank");
	});

	it("says which one is being refreshed, and then which one was last and when", async () => {
		const page = await componentPage({ as: "owner" });
		const answer = Promise.withResolvers<void>();
		const held = (acmeAt: number) => {
			const reports = [
				{ ...RADIUS, checkedAt: (now - 150 * 60_000) as EpochMs },
				{ ...ACME, checkedAt: acmeAt as EpochMs },
				// Read last, but it has no figure to be new.
				{ ...ACME, id: "note", title: "Noted", windows: [], note: "It has no figures." },
			];
			return {
				...heldUsage(reports, []),
				can: { manage: { refresh: (args: object) => ("source" in args ? answer.promise : Promise.resolve()) } },
			} as unknown as ReturnType<typeof heldUsage>;
		};
		page.render(<SubscriptionsSection held={held(now - 300 * 60_000)} />);
		const says = (text: string) =>
			waitFor(() => assert.equal(document.querySelector("[data-usage-status]")?.textContent, text));
		await says("Radius refreshed · 2h");
		await page.user.click(page.screen.getByRole("button", { name: "Refresh Acme" }));
		await says("Refreshing Acme…");
		page.render(<SubscriptionsSection held={held(Date.now())} />);
		answer.resolve();
		await says("Acme refreshed · now");
	});

	it("says how it is paid for in a small label, and in full to a pointer, the focus, a finger and a screen reader", async () => {
		const page = await componentPage({ as: "owner" });
		page.render(<SubscriptionsSection held={heldUsage([RADIUS, { ...ACME, plan: "Pro" }])} />);
		const labelOf = async (name: string) =>
			(await page.screen.findByRole("region", { name })).querySelector<HTMLElement>("[data-billing]")!;
		const [paid, plan] = [await labelOf("Radius"), await labelOf("Acme")];
		assert.deepEqual(
			[paid.innerText, plan.innerText].map((text) => text.split("\n")[0]),
			["API", "SUB"],
		);
		assert.deepEqual(
			[paid, plan].map((label) => label.lastElementChild?.textContent),
			["Pay per use", "Subscription"],
		);
		const tooltip = (text: string) =>
			waitFor(() => assert.equal(document.querySelector("strong")?.textContent, text));
		await page.user.hover(paid);
		await tooltip("Pay per use");
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.equal(document.querySelector("strong"), null));
		await page.user.tab();
		await page.user.tab();
		await tooltip(document.activeElement === paid ? "Pay per use" : "Subscription");
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.equal(document.querySelector("strong"), null));
		plan.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
		await tooltip("Subscription");
	});

	it("says a sentence where it has no figure, and offers no refresh of it", async () => {
		const page = await componentPage({ as: "owner" });
		const note = "It doesn't report its credit.";
		const { credit: _credit, ...bare } = RADIUS;
		page.render(<SubscriptionsSection held={heldUsage([{ ...bare, note }, ACME], [])} />);
		await page.screen.findByText(note);
		await page.screen.findByRole("button", { name: "Refresh Acme" });
		assert.equal(page.screen.queryByRole("button", { name: "Refresh Radius" }), null);
		assert.equal(page.screen.queryByRole("button", { name: /Couldn't/ }), null);
	});

	it("says how many limit resets there are, and nothing where there are none", async () => {
		const page = await componentPage({ as: "owner" });
		// Noon, so that it is the same day wherever the test runs.
		const expiresAt = new Date(new Date().getFullYear() + 1, 0, 4, 12).getTime() as EpochMs;
		const withResets = (limitResets: UsageReport["limitResets"]) =>
			page.render(<SubscriptionsSection held={heldUsage([{ ...ACME, ...(limitResets && { limitResets }) }])} />);
		withResets({ available: 1, expiresAt });
		await page.screen.findByText("1 limit reset available, expires January 4");
		withResets({ available: 2, expiresAt });
		await page.screen.findByText("2 limit resets available, the first expires January 4");
		for (const none of [{ available: 0 }, undefined]) {
			withResets(none);
			await waitFor(() => assert.equal(page.screen.queryByText(/limit reset/), null));
		}
	});

	it("has its heading on one line, in the same columns for each, down to 320px", async () => {
		const page = await componentPage({ as: "owner", viewport: { width: 320, height: 800, phone: true } });
		const inDays = new Date(Date.now() + 136 * 3_600_000);
		const reports = [
			{ ...RADIUS, manageUrl: "https://radius.example" },
			{ ...ACME, title: "Claude Code", plan: "Max 20x", windows: [usageLimit("Claude & GPT", 5, 100, inDays)] },
			{ ...ACME, id: "long", title: "Antigravity", plan: "Google AI Ultra for Business" },
		];
		page.render(
			<div style={{ containerType: "inline-size", marginInline: 16 }}>
				<SubscriptionsSection held={heldUsage(reports, [])} />
			</div>,
		);
		await page.screen.findByRole("heading", { name: "Antigravity" });
		const heads = [...document.querySelectorAll("header")].map((head) =>
			[...head.children].map((child) => child.getBoundingClientRect()),
		);
		assert.equal(heads.length, 3);
		for (const boxes of heads) {
			const [name, , label, refresh, manage] = boxes as [DOMRect, DOMRect, DOMRect, DOMRect, DOMRect];
			const middle = ({ top, height }: DOMRect) => Math.round(top + height / 2);
			assert.deepEqual([label, refresh, manage].map(middle), [middle(name), middle(name), middle(name)]);
			boxes.slice(1).forEach((box, at) => assert.ok(box.left >= boxes[at]!.right - 0.5, "nothing overlaps"));
			assert.deepEqual([manage.width, manage.height, refresh.width, refresh.height], [40, 40, 40, 40]);
			assert.deepEqual(
				[label.left, refresh.left, manage.left],
				heads[0]!.slice(2).map(({ left }) => left),
			);
		}
		assert.ok(document.documentElement.scrollWidth <= 320);
		const lines = (text: string) => {
			const range = document.createRange();
			range.selectNodeContents(page.screen.getByText(text));
			return new Set([...range.getClientRects()].map(({ top }) => top)).size;
		};
		assert.deepEqual([lines("$28.45 left"), lines("Max 20x")], [1, 1]);
	});

	it("keeps the labels beside the buttons, and the line's end where a provider has nothing to refresh", async () => {
		const page = await componentPage({ as: "owner" });
		const inDays = new Date(Date.now() + 136 * 3_600_000);
		const reports = [
			{ ...ACME, windows: [usageLimit("Acme", 168, 10, inDays)] },
			{ ...ACME, id: "note", title: "Noted", plan: undefined, windows: [], note: "It has no figures." },
		];
		page.render(<SubscriptionsSection held={heldUsage(reports, [])} />);
		await page.screen.findByText("It has no figures.");
		const boxOf = (report: string, part: string) => {
			const box = document.querySelector(`[data-usage-report="${report}"] header ${part}`)?.getBoundingClientRect();
			assert.ok(box !== undefined, `${report} has ${part}`);
			return box;
		};
		assert.equal(document.querySelector('[data-usage-report="note"] [data-usage-refresh]'), null);
		for (const part of ["[data-billing]", "[data-usage-manage]"])
			assert.equal(boxOf("note", part).left, boxOf("acme", part).left);
		const gap = boxOf("acme", "[data-usage-refresh]").left - boxOf("acme", "[data-billing]").right;
		assert.ok(gap >= 0 && gap <= 24, `the label is ${gap}px from the buttons, however long a reset is`);
	});

	it("offers no refresh to a reader who may not, and asks for none", async () => {
		const page = await componentPage({ as: "owner" });
		page.render(<SubscriptionsSection held={heldUsage([{ ...ACME, checkedAt: NO_TIME }])} />);
		await page.screen.findByText("10%");
		assert.equal(page.screen.queryByRole("button"), null);
	});

	it("gives a limit's row room around its text, which stays in line with the heading", async () => {
		const page = await componentPage({ as: "owner" });
		page.render(<SubscriptionsSection held={heldUsage([ACME], [])} />);
		const row = (await page.screen.findByText("10%")).parentElement;
		const heading = page.screen.getByRole("heading", { name: "Acme" });
		const head = heading.parentElement?.getBoundingClientRect();
		assert.ok(row !== null && head !== undefined);
		const { left, right } = row.getBoundingClientRect();
		assert.equal(row.firstElementChild?.getBoundingClientRect().left, heading.getBoundingClientRect().left);
		assert.ok(left < head.left, "the fill begins before the text");
		assert.equal(right - head.right, head.left - left, "and ends as far after the heading's rule");
	});

	it("colours only its own percentage when a limit is nearly used up", async () => {
		const page = await componentPage({ as: "owner" });
		const reports = [{ ...ACME, windows: [usageLimit("Acme", 5, 97), usageLimit("Acme", 168, 10)] }];
		page.render(
			<>
				<SubscriptionsSection held={heldUsage(reports)} />
				<span data-alarm="negative">beside</span>
				<span>plain</span>
			</>,
		);
		const colorOf = (text: string) => getComputedStyle(page.screen.getByText(text)).color;
		await page.screen.findByText("97%");
		assert.notEqual(colorOf("97%"), colorOf("10%"));
		assert.equal(colorOf("beside"), colorOf("plain"), "another component's alarm is not this one's to colour");
	});
});

describe("figures while someone looks", () => {
	it("are read again when they are old, once for each reading", async () => {
		const page = await componentPage({ as: "owner" });
		const asked: unknown[] = [];
		const old = { ...ACME, checkedAt: NO_TIME };
		page.render(<SubscriptionsSection held={heldUsage([old], asked)} />);
		await waitFor(() => assert.deepEqual(asked, [{ maxAge: FRESH_FIGURES_MS }]));
		const read = { ...ACME, windows: [usageLimit("Acme", 168, 20)] };
		page.render(<SubscriptionsSection held={heldUsage([read], asked)} />);
		await page.screen.findByText("20%");
		document.dispatchEvent(new Event("visibilitychange"));
		await page.loaded();
		assert.equal(asked.length, 1, "young figures stand, also as the page comes back to the front");
	});

	it("are read again however young, when an earlier version kept them, and shown meanwhile", async () => {
		const page = await componentPage({ as: "owner" });
		const asked: unknown[] = [];
		const { covered: _covered, ...old } = ACME;
		page.render(<SubscriptionsSection held={heldUsage([old], asked)} />);
		await page.screen.findByText("10%");
		await waitFor(() => assert.deepEqual(asked, [{ maxAge: FRESH_FIGURES_MS }]));
	});

	it("are asked for with the newest refresh, not the one of the first render", async () => {
		const page = await componentPage({ as: "owner" });
		const first: unknown[] = [];
		const second: unknown[] = [];
		page.render(<SubscriptionsSection held={heldUsage([ACME], first)} />);
		await page.screen.findByText("10%");
		page.render(<SubscriptionsSection held={heldUsage([{ ...ACME, checkedAt: NO_TIME }], second)} />);
		await waitFor(() => assert.deepEqual(second, [{ maxAge: FRESH_FIGURES_MS }]));
		assert.deepEqual(first, []);
	});
});
