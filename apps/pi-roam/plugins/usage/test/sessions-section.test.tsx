// The Sessions section's figures: a provider opens to its models, a hover says more, the calendar takes the arrow keys,
// and a problem gives its reason.
// roam-test: server shared/page-server.ts

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochNow } from "@earendil-works/pi-roam/v1";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { SessionFigures, SessionProblem } from "../sessions-section.tsx";
import { sessionStats } from "../session-stats.ts";
import { PLAN } from "./held-usage.ts";

const now = epochNow();
const ANSWER = { folder: "~/code", model: "opus", at: now, tokens: 100, cached: 50 };
const STATS = {
	...sessionStats(
		[
			{ ...ANSWER, session: "one", provider: "acme", value: 3, covered: true },
			{ ...ANSWER, session: "two", provider: "acme", value: 1, covered: true },
			{ ...ANSWER, session: "two", provider: "radius", value: 1, covered: false },
		],
		[],
		new Date(now),
	),
	checkedAt: now,
};

function showFigures(page: ComponentPage): void {
	const reports = [{ id: "acme", title: "Acme", ...PLAN, windows: [], checkedAt: now }];
	page.render(<SessionFigures days={30} reports={reports} stats={STATS} />);
}

describe("the breakdown", () => {
	it("opens a provider to its models, and a shared model to its providers", async () => {
		const page = await componentPage({ as: "owner" });
		showFigures(page);
		await page.user.click(await page.screen.findByRole("button", { name: "Acme" }));
		await page.user.hover(await page.screen.findByRole("row", { name: /^opus/ }));
		await page.screen.findByText("Acme, opus");
		await page.screen.findByText("On subscription");
		const paid = await page.screen.findByRole("row", { name: /^radius/i });
		assert.match(paid.textContent ?? "", /\$1\.00$/, "paid: no mark");
		await page.user.click(page.screen.getByRole("button", { name: "Model" }));
		await page.screen.findByText("2 providers");
		await page.user.click(page.screen.getByRole("button", { name: "opus" }));
		await page.screen.findByRole("row", { name: /^radius/ });
	});

	it("opens and closes by a press anywhere on the line", async () => {
		const page = await componentPage({ as: "owner" });
		showFigures(page);
		const button = await page.screen.findByRole("button", { name: "Acme" });
		const isOpen = (open: boolean) => waitFor(() => assert.equal(button.getAttribute("aria-expanded"), String(open)));
		await page.user.click(page.screen.getByText("67%"));
		await isOpen(true);
		await page.user.click(button);
		await isOpen(false);
	});
});

describe("the totals", () => {
	it("set what was paid apart from what the subscriptions cover", async () => {
		const page = await componentPage({ as: "owner" });
		showFigures(page);
		await page.screen.findByText("$5.00* on API");
		await page.screen.findByText("* Cost at API prices. Your subscription covers it.");
	});
});

describe("the calendar", () => {
	it("is one stop of the Tab key, and the arrow keys move between its days", async () => {
		const page = await componentPage({ as: "owner" });
		showFigures(page);
		const calendar = await page.screen.findByRole("group", { name: "Use per day, last 90 days" });
		const stops = () => [...calendar.querySelectorAll<HTMLElement>('[tabindex="0"]')].map((day) => day.dataset.cell);
		const isAt = (cell: string) =>
			waitFor(() => {
				assert.equal((document.activeElement as HTMLElement | null)?.dataset.cell, cell);
				assert.deepEqual(stops(), [cell]);
			});
		assert.deepEqual(stops(), ["89"], "today first");
		calendar.querySelector<HTMLElement>('[data-cell="89"]')?.focus();
		await isAt("89");
		await page.user.keyboard("{ArrowRight}");
		await isAt("89");
		await page.user.keyboard("{ArrowLeft}");
		await isAt("82");
		await page.user.keyboard("{ArrowUp}");
		await isAt("81");
		await page.user.keyboard("{ArrowDown}");
		await isAt("82");
	});
});

describe("a session problem", () => {
	it("says what isn't counted, its reason one press away", async () => {
		const page = await componentPage({ as: "owner" });
		page.render(<SessionProblem problem={{ what: "some", count: 1, detail: "no such table: entries" }} />);
		await page.user.click(await page.screen.findByRole("button", { name: /1 session couldn't be read/ }));
		await page.screen.findByText("no such table: entries");
	});
});
