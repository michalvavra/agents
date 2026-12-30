# Usage

How much of your AI subscriptions is used, when their limits reset, and what your Pi Roam sessions used. It opens from a link below the sidebar's Search, which ends with a circle of one limit, or as a tab beside a chat (the "+" menu).

- **Subscriptions**: Radius's prepaid credit, then every provider's limits: how much is used, and when it resets. A small label says how it is paid for: **SUB** for a subscription, **API** for what is paid per use; the icon after Refresh opens the provider's own page. Limit resets you can use by hand show with their number and when they expire. A signed in TypeSafe provider is listed too, without a figure: TypeSafe has no way to ask for its credit. The mark on a bar is how much of the time has passed. The line at the end says which one was refreshed last, and how long ago.
- **Sessions**: what Pi Roam's sessions used in the last 7, 30 or 90 days, by provider, model, folder, weekday and time of day. A provider opens to its models. **Paid** is what providers billed by use cost. `*` marks what a subscription covers: its price on the API, not a real cost. Only admins see it, as it names folders.

The circle beside Usage in the sidebar is how much of one limit is used, the number in it the percentage; hover or focus the link to see whose limit it is. It shows Claude's week until you choose another in **Global's Settings → Usage → Sidebar circle**: any limit the subscriptions report now, or the most used one. The choice is one for the whole Pi, for everyone from Editor up to change. While the chosen limit isn't reported (its plugin is off, or it is signed out and has no figures), the circle shows the most used one and says so; the choice stays. When a read fails, the circle keeps the last figure and says when it was read, until that limit has reset.

The last figures show at once, from Pi's cache folder (`<cache>/michalvavra.usage/`, safe to delete). While you look, figures older than 5 minutes, or kept by a version before 1.1.0, are read again in the background; a refresh button reads them now. Nothing is read while nobody looks.

## Model preferences

Agents can ask which models to use, and get your preferences joined with what is left right now. It is off until an Admin turns on **Global's Settings → Usage → Model preferences**. It is only a hint: nothing is blocked or switched, and a model you name or set always wins.

The list has a row for everything that shares its limits: Claude Code is one, Antigravity two (Gemini, and Claude & GPT). Drag a row by its grip, or use its ⋯ menu, to put it in one of three groups:

- **Use**: in this order, agents take these by themselves, the first one first. In this group, what is paid for by use can be spent without asking, and the row says so.
- **Ask me first**: agents ask before they use one.
- **Avoid**: agents aren't offered these.

Open a row to see its models. **Choose models** allows only some: one by one, or a whole family ("All DeepSeek models"), which takes in its later models too. **Selected** shows those alone, **All** has a search. With none selected, agents get nothing from the row. **Use all** allows every model again and remembers what was selected.

What agents are told follows the limits: models with nothing left are skipped, with the reason and the reset, and so is a provider that needs signing in again; those with less than 15% left come after the others until the reset. A limit without a current figure is told as unknown, never as unlimited. Your order itself never changes. A new subscription goes to the end of the first group and a new provider paid for by use to the end of the second. A row whose provider is gone keeps its place, and turning the preferences off keeps them all.

The preferences are one set for the whole Pi. Everyone who sees these Settings sees them; only Admins change them, as they decide what agents may spend.

## Add a subscription

In the provider's own plugin, contribute one source from its server facet. That gives it its limits, its link to manage it, its refresh, and its name in the Sessions figures:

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
- `providerKind` is the kind of the model provider the subscription is about (`AcmeProviderKind.name`), so that the model preferences know its models. Leave it out for one of Pi Roam's own providers, whose id is then the source's.
- A prepaid balance goes in `credit: { remaining, currency }`, with `windows: []`.
- Resets a person can use by hand go in `limitResets: { available, expiresAt?, periods? }`, `periods` being those of the limits they bring back. Leave it out when the provider doesn't say: that is not the same as none. Never put in anything that could use one.
- `note` is a sentence in place of figures a provider doesn't report.
- `hasChatModels: false` keeps a provider without chat models out of the model preferences.
- When it can't be read, throw an error in words a person can act on: it shows beside the last good figures, and is logged. A read is given up on after 45 seconds, and a page tries a failed one again after a minute.

For the model preferences, say which models a limit counts where it isn't all of them. Models are named by the beginnings of their ids, in whole parts: `acme-large` is `acme-large-2`, not `acme-larger`.

```ts
limitGroups: [
	// One row each in the preferences. `key` is stored: never change it.
	{ key: "text", label: "Text", modelPrefixes: ["acme"], periods: ["5h", "7d"] },
	{ key: "code", label: "Code", modelPrefixes: ["coder"] },
],
read: async () => ({
	windows: [
		{ ...usageLimit("Text", 5, 20), group: "text" },
		// Of the same group, for its large models alone: the tightest limit that counts a model decides.
		{ ...usageLimit("Large", 168, 60), group: "text", modelPrefixes: ["acme-large"] },
		{ ...usageLimit("Code", 168, 10), group: "code" },
	],
}),
```

`periods` are the limits a group always has: one that isn't reported is then told as unknown, never as unlimited. Without `limitGroups` all models are one group, and windows need no `group`.

A plugin of the same repository imports `../usage/sources.ts` instead of the package. `radius-source.server.ts` here is an example with a balance. A provider without a source still shows in the Sessions figures, by its id.

What other plugins may import:

| Module | What |
| --- | --- |
| `usage/sources` | `SubscriptionSources`, `usageLimit`, `DEFAULT_LIMIT_GROUP` and the source's types, for server facets |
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
- `michalvavra__usage__overview__refresh`: reads every subscription again, or only `source`, and answers with what is known of the others.
- `michalvavra__usage__overview__available_models`: the models to use by the person's preferences and current usage, or those `query` finds ("opus"). It is there only while the model preferences are on. It answers `recommended` and `askFirst`, best first, each with `provider` and `model` as a subagent and a session take them, and `skipped` with the reasons. Figures older than 5 minutes are read again first, for at most 10 seconds; after that the last ones are used, and the answer says so.

While the preferences are on, the line agents see of these tools says to check them before choosing a model for a subagent.

### The record of a suggestion

Each answer of `available_models` adds one entry to the conversation that asked: kind `michalvavra.usage.suggestion`, its shape and version in `suggestion-record.ts`. It has the query, what counted as low, and per limit group its place, what was left and the model ids. The model never gets it. **Session Info** shows it under Trace and Data; in the chat it has no text, but a line of steps ends at it and a new one begins. Nothing reads it yet.

For stats later: the entries are in the same table as the answers ("Sessions" above). An answer's `provider` and `model` are a group's `source` and one of its `models`, and an answer of a subagent is in its own conversation, whose id the spawning call has as its subject. That a suggested model was used after a suggestion doesn't say it was used because of it.

Both `usage` and `refresh`, and the suggestions, tell of limit resets. No tool uses one: agents are told to mention them to the person.

## Develop

In the package's folder (`apps/pi-roam`), with Node 26.15.1 or newer:

```sh
pnpm run check
pnpm test
pnpm run test:page
```

`test-plugins/acme-models` has the made-up subscriptions and models the page tests of the model preferences run on.

## License

MIT, see `LICENSE`.
