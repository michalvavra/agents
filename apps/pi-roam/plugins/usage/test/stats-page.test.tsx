// The page's sections in a real browser: a provider's own refresh, a failure beside the last good figures, what a hover
// says, and a session problem's reason.
import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import type { UsageReport } from "../contract.ts";
import { sessionStats } from "../session-stats.ts";
import { Problem, Stats } from "../sessions-section.tsx";
import type { HeldStats } from "../stats-page.tsx";
import { SubscriptionsSection } from "../subscriptions-section.tsx";

const now = Date.now() as UsageReport["checkedAt"];

it("refreshes one provider, and shows a failure beside its last figures", async () => {
	const page = await componentPage({ as: "owner" });
	const asked: unknown[] = [];
	const window = { id: "w", name: "Claude", period: "7d", usedPercent: 10 };
	const reports: UsageReport[] = [
		{ id: "radius", title: "Radius", windows: [], credit: { remaining: 28.45, currency: "USD" }, checkedAt: now },
		{
			id: "claude-code",
			title: "Claude Code",
			manageUrl: "https://claude.ai/settings/usage",
			windows: [window],
			error: "It answered 503.",
			checkedAt: now,
		},
	];
	const held = {
		data: { snapshot: { reports, checkedAt: now } },
		can: { manage: { refresh: async (args: unknown) => void asked.push(args) } },
	} as unknown as HeldStats;
	page.render(<SubscriptionsSection held={held} />);
	await page.screen.findByText("$28.45 left");
	await page.screen.findByText("10%");
	await page.user.click(page.screen.getByRole("button", { name: /Couldn't refresh/ }));
	await page.screen.findByText("It answered 503.");
	await page.user.click(page.screen.getByRole("button", { name: "Refresh Claude Code" }));
	await waitFor(() => assert.deepEqual(asked, [{ source: "claude-code" }]));
	const manage = page.screen.getByRole("link", { name: /Manage Claude Code/ });
	assert.equal(manage.getAttribute("href"), "https://claude.ai/settings/usage");
});

it("opens a provider to its models, says more on hover, and why sessions couldn't be read", async () => {
	const page = await componentPage({ as: "owner" });
	const answer = { folder: "~/code", model: "opus", at: now, tokens: 100, cached: 50 };
	const stats = sessionStats(
		[
			{ ...answer, session: "one", provider: "claude-code", value: 3, covered: true },
			{ ...answer, session: "two", provider: "claude-code", value: 1, covered: true },
			{ ...answer, session: "two", provider: "radius", value: 1, covered: false },
		],
		[],
		new Date(now),
	);
	const reports = [{ id: "claude-code", title: "Claude Code", windows: [], checkedAt: now }];
	page.render(
		<>
			<Problem problem={{ what: "some", count: 1, detail: "no such table: entries" }} />
			<Stats days={30} reports={reports} stats={{ ...stats, checkedAt: now }} />
		</>,
	);
	await page.user.click(await page.screen.findByRole("button", { name: "Claude Code" }));
	await page.user.hover(await page.screen.findByRole("row", { name: /^opus/ }));
	await page.screen.findByText("Claude Code, opus");
	await page.screen.findByText("On subscription");
	await page.screen.findByText("$5.00* on API");
	await page.screen.findByText(/Your subscription covers it/);
	assert.match(
		(await page.screen.findByRole("row", { name: /^radius/i })).textContent ?? "",
		/\$1\.00$/,
		"paid: no mark",
	);
	await page.user.click(page.screen.getByRole("button", { name: "Model" }));
	await page.screen.findByText("2 providers");
	await page.user.click(page.screen.getByRole("button", { name: "opus" }));
	await page.screen.findByRole("row", { name: /^radius/ });
	await page.user.click(page.screen.getByRole("button", { name: /1 session couldn't be read/ }));
	await page.screen.findByText("no such table: entries");
});
