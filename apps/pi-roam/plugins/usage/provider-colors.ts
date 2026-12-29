// How the sessions' figures name and colour providers. A provider keeps its colour whatever range shows, as the order
// is the longest range's. The colours themselves are in `sessions-section.module.css`.

import type { SessionStats, UsageReport } from "./contract.ts";

/** How many providers have a colour of their own; the rest share one. */
const OWN_COLORS = 6;

/** A provider's title and colour (a CSS value), by its id. */
export type ProviderLooks = {
	readonly nameOf: (id: string) => string;
	readonly colorOf: (id: string) => string;
};

/** The looks of the providers in `ranges`, named by `reports`; one without a source goes by its id. */
export function providerLooks(
	reports: readonly Pick<UsageReport, "id" | "title">[],
	ranges: SessionStats["ranges"],
): ProviderLooks {
	const titles = new Map(reports.map(({ id, title }) => [id, title]));
	const order = (ranges.at(-1)?.providers ?? []).map(({ key }) => key);
	return {
		nameOf: (id) => titles.get(id) ?? id,
		colorOf: (id) => {
			const place = order.indexOf(id);
			return `var(--usage-color-${place === -1 || place >= OWN_COLORS ? "other" : place + 1})`;
		},
	};
}
