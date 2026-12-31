// The Subscriptions section: a provider's own refresh, a failure beside the last good figures, and figures read again
// only when they are old.
// roam-test: server shared/page-server.ts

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
	it("shows a failure beside its last figures, colours a limit nearly used up, and refreshes alone", async () => {
		const page = await componentPage({ as: "owner" });
		const asked: unknown[] = [];
		const windows = [...ACME.windows, usageLimit("Acme", 5, 97)];
		const failed = { ...ACME, windows, error: "It answered 503." };
		page.render(<SubscriptionsSection held={heldUsage([RADIUS, failed], asked)} />);
		await page.screen.findByText("$28.45 left");
		const colorOf = (text: string) => getComputedStyle(page.screen.getByText(text)).color;
		assert.notEqual(colorOf("97%"), colorOf("10%"));
		await page.user.click(page.screen.getByRole("button", { name: /Couldn't refresh/ }));
		await page.screen.findByText("It answered 503.");
		await page.user.click(page.screen.getByRole("button", { name: "Refresh Acme" }));
		await waitFor(() => assert.deepEqual(asked, [{ source: "acme" }]));
		const manage = page.screen.getByRole("link", { name: "Manage Acme" });
		assert.equal(manage.getAttribute("href"), "https://acme.example/usage");
		assert.equal(manage.getAttribute("target"), "_blank");
	});

	it("says a sentence where it has no figure, with no refresh of it, and how many limit resets there are", async () => {
		const page = await componentPage({ as: "owner" });
		const note = "It doesn't report its credit.";
		const { credit: _credit, ...bare } = RADIUS;
		// Noon, so that it is the same day wherever the test runs.
		const expiresAt = new Date(new Date().getFullYear() + 1, 0, 4, 12).getTime() as EpochMs;
		const withResets = (limitResets: UsageReport["limitResets"]) =>
			page.render(
				<SubscriptionsSection
					held={heldUsage(
						[
							{ ...bare, note },
							{ ...ACME, limitResets },
						],
						[],
					)}
				/>,
			);
		withResets({ available: 1, expiresAt });
		await page.screen.findByText(note);
		page.screen.getByText("1 limit reset available, expires January 4");
		page.screen.getByRole("button", { name: "Refresh Acme" });
		assert.equal(page.screen.queryByRole("button", { name: "Refresh Radius" }), null);
		assert.equal(page.screen.queryByRole("button", { name: /Couldn't/ }), null);
		withResets({ available: 2, expiresAt });
		await page.screen.findByText("2 limit resets available, the first expires January 4");
		withResets({ available: 0 });
		await waitFor(() => assert.equal(page.screen.queryByText(/limit reset/), null));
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

	it("offers no refresh to a reader who may not, and asks for none", async () => {
		const page = await componentPage({ as: "owner" });
		page.render(<SubscriptionsSection held={heldUsage([{ ...ACME, checkedAt: NO_TIME }])} />);
		await page.screen.findByText("10%");
		assert.equal(page.screen.queryByRole("button"), null);
	});
});

describe("figures while someone looks", () => {
	it("are read again when they are old, once for each reading, with the newest refresh", async () => {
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
		const askedLater: unknown[] = [];
		page.render(<SubscriptionsSection held={heldUsage([old], askedLater)} />);
		await waitFor(() => assert.deepEqual(askedLater, [{ maxAge: FRESH_FIGURES_MS }]));
		assert.equal(asked.length, 1);
	});

	it("are read again however young, when an earlier version kept them, and shown meanwhile", async () => {
		const page = await componentPage({ as: "owner" });
		const asked: unknown[] = [];
		const { covered: _covered, ...old } = ACME;
		page.render(<SubscriptionsSection held={heldUsage([old], asked)} />);
		await page.screen.findByText("10%");
		await waitFor(() => assert.deepEqual(asked, [{ maxAge: FRESH_FIGURES_MS }]));
	});
});
