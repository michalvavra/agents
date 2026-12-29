// The Subscriptions section: a provider's own refresh, a failure beside the last good figures, and figures read again
// only when they are old.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochNow, NO_TIME } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import type { UsageReport } from "../contract.ts";
import { usageLimit } from "../sources.ts";
import { SubscriptionsSection } from "../subscriptions-section.tsx";
import { FRESH_FIGURES_MS } from "../use-fresh-figures.ts";
import { heldUsage } from "./held-usage.ts";

const now = epochNow();
const RADIUS: UsageReport = {
	id: "radius",
	title: "Radius",
	windows: [],
	credit: { remaining: 28.45, currency: "USD" },
	checkedAt: now,
};
const ACME: UsageReport = {
	id: "acme",
	title: "Acme",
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
		const manage = page.screen.getByRole("link", { name: "Manage Acme in the browser" });
		assert.equal(manage.getAttribute("href"), "https://acme.example/usage");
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
