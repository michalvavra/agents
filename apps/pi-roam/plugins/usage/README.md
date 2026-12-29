# Provider stats

Your AI subscriptions and sessions in one place. It opens from a link below the sidebar's Search, which ends with your most used limit, or as a tab beside a chat (the "+" menu).

- **Subscriptions**: Radius's prepaid credit, then every provider's limits: how much is used, and when it resets. The mark on a bar is how much of the time has passed.
- **Sessions**: what Pi Roam's sessions used in the last 7, 30 or 90 days, by provider, model, folder, weekday and time of day. A provider opens to its models. **Paid** is what providers billed by use cost (Radius). `*` marks what a subscription covers: its price on the API, not a real cost. Only admins see it, as it names folders.

The last figures show at once, from Pi's cache folder (`<cache>/michalvavra.provider-stats/`, safe to delete). While you look, figures older than 5 minutes are read again in the background; a refresh button reads them now. Nothing is read while nobody looks.

## Add a subscription

In the provider's own plugin, contribute one source. That gives it its limits, its Manage link, its refresh, and its name and models in the Sessions graphs:

```ts
import { SubscriptionSources, usageLimit } from "michalvavra-provider-stats/sources";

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
```

- `usageLimit(name, hours, usedPercent, resetsAt?)` makes a limit: 5 hours, or 168 for a week.
- A prepaid balance goes in `credit: { remaining, currency }` instead.
- When it can't be read, throw an error in words a person can act on: it shows beside the last good figures, and is logged.
- In the plugin's `package.json`: `"michalvavra-provider-stats": "file:../provider-stats"`, then `npm install --ignore-scripts --install-links`.

Examples: `radius-source.server.ts` here (a balance), and the Claude Code and Antigravity plugins' `server.ts` (limits). A provider without a source still shows in the graphs, by its id.

## Sessions

Pi Roam has no API for the use of all sessions, so `session-reader.server.ts` reads its files, strictly read only:

- `<data>/workers/<session>/store.sqlite`, table `pi.harness.durable:entries`: each `pi.assistant` entry's provider, model, time, tokens and price.
- `<data>/server/store.sqlite`, table `pi.sessions.store:pi.sessions.agents`: each session's folder.

This layout is not documented (checked with Pi Roam 1.12.0): an update may change it. The page then says what couldn't be read, with the reason under the notice. To fix it, look for `michalvavra.provider-stats` in the server's log, which names the file and the error, and change the two queries at the top of `session-reader.server.ts`.

Prices are those Pi Roam computed for each answer. An answer without one (Antigravity) gets its model's price from the makers' lists Pi Roam ships (`list-prices.server.ts`); a model on none of them shows "—". Both are estimates from token counts.

Not counted: summaries made by compaction, and sessions that were deleted.

## For agents

- `michalvavra__provider_stats__overview__usage`: every subscription's last reading.
- `michalvavra__provider_stats__overview__refresh`: reads every subscription again and answers.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```
