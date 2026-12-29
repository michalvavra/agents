# Usage

How much of your AI subscriptions is used, when their limits reset, and what your Pi Roam sessions used. It opens from a link below the sidebar's Search, which ends with a circle of one limit, or as a tab beside a chat (the "+" menu).

- **Subscriptions**: Radius's prepaid credit, then every provider's limits: how much is used, and when it resets. The mark on a bar is how much of the time has passed.
- **Sessions**: what Pi Roam's sessions used in the last 7, 30 or 90 days, by provider, model, folder, weekday and time of day. A provider opens to its models. **Paid** is what providers billed by use cost. `*` marks what a subscription covers: its price on the API, not a real cost. Only admins see it, as it names folders.

The circle beside Usage in the sidebar is how much of one limit is used, the number in it the percentage; hover or focus the link to see whose limit it is. It shows Claude's week until you choose another in **Global's Settings → Usage → Sidebar circle**: any limit the subscriptions report now, or the most used one. The choice is one for the whole Pi, for everyone from Editor up to change. While the chosen limit isn't reported (its plugin is off, or it is signed out and has no figures), the circle shows the most used one and says so; the choice stays. When a read fails, the circle keeps the last figure and says when it was read, until that limit has reset.

The last figures show at once, from Pi's cache folder (`<cache>/michalvavra.usage/`, safe to delete). While you look, figures older than 5 minutes are read again in the background; a refresh button reads them now. Nothing is read while nobody looks.

## Add a subscription

In the provider's own plugin, contribute one source from its server facet. That gives it its limits, its Manage link, its refresh, and its name in the Sessions figures:

```ts
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { SubscriptionSources, usageLimit } from "michalvavra-pi-roam-plugins/usage/sources";

export default defineFacet((_host, self) => {
	self.contribute(SubscriptionSources, [
		{
			id: "acme", // the provider id its models answer under in sessions
			title: "Acme",
			manageUrl: "https://acme.example/settings/usage",
			billing: "subscription", // or "usage": each answer is paid for
			read: async (ctx) => {
				const usage = await readAcme(ctx.abortSignal);
				return { plan: usage.plan, windows: [usageLimit("Acme", 5, usage.percent, new Date(usage.resetsAt))] };
			},
		},
	]);
});
```

- `usageLimit(name, hours, usedPercent, resetsAt?)` makes a limit: 5 hours, or 168 for a week.
- A prepaid balance goes in `credit: { remaining, currency }`, with `windows: []`.
- When it can't be read, throw an error in words a person can act on: it shows beside the last good figures, and is logged. A read is given up on after 45 seconds, and a page tries a failed one again after a minute.

A plugin of the same repository imports `../usage/sources.ts` instead of the package. `radius-source.server.ts` here is an example with a balance. A provider without a source still shows in the Sessions figures, by its id.

What other plugins may import:

| Module | What |
| --- | --- |
| `usage/sources` | `SubscriptionSources`, `usageLimit` and the source's types, for server facets |
| `usage/contract` | `UsageOverviewKind` and the shapes it serves, for any facet |
| `usage/contract.web` | `UsageSheet` and `UsageTab`, to link to the page |

## Sessions

Pi Roam has no API for the use of all sessions, so `session-reader.server.ts` reads its files. It opens them read only, so no store and no write-ahead log (`-wal`) changes; SQLite may make or rewrite the log's index (`store.sqlite-shm`) beside a store that has a log, as after a worker that crashed:

- `<data>/workers/<session>/store.sqlite`, table `pi.harness.durable:entries`: each `pi.assistant` entry's provider, model, time, tokens and price.
- `<data>/server/store.sqlite`, table `pi.sessions.store:pi.sessions.agents`: each session's folder.

This layout is not documented (checked with Pi Roam 1.12.0): an update may change it. The page then says what couldn't be read, with the reason under the notice. To fix it, look for `michalvavra.usage` in the server's log, which names the file and the error, and change the two queries at the top of `session-reader.server.ts`.

Prices are those Pi Roam computed for each answer. An answer without one gets its model's price from the makers' lists Pi Roam ships (`list-prices.server.ts`); a model on none of them shows "—". Both are estimates from token counts.

Not counted: summaries made by compaction, and sessions that were deleted.

## For agents

- `michalvavra__usage__overview__usage`: every subscription's last reading.
- `michalvavra__usage__overview__refresh`: reads every subscription again and answers.

## Develop

In the package's folder (`apps/pi-roam`), with Node 26.15.1 or newer:

```sh
pnpm run check
pnpm test
pnpm run test:page
```

## License

MIT, see `LICENSE`.
