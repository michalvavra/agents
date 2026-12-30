// The Usage thing's part of its Settings face, on a real server's thing: the choice is the server's, only the figures
// are the case's own, as no provider reports any here. The sidebar's ring stands beside it, as on a Pi's page.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochNow, idOf, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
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
