## [0.4.0]

### Changed

- The last figures show at once, also after a restart (kept in Pi's cache folder), while newer ones are read behind them.
- Nothing is read until someone looks: the subscriptions while the page is in front, the sessions once their tab shows.

### Fixed

- Subscriptions no longer stays at "Loading…" when a provider's plugin starts after this one.
- Closing the page or locking the phone no longer cancels a read, a provider that hangs is given up on after 45 seconds, and when nothing can be read the last figures stay.

## [0.3.0]

### Added

- A price for Antigravity's answers, from Google's, Anthropic's and OpenAI's API price lists.
- What was really paid stands apart from what a subscription covers, marked with `*`.

### Changed

- On a phone the page no longer scrolls sideways: a wide table scrolls in its own place, with models' full names, and Manage and Refresh have a line of their own.
- Opens from a link below the sidebar's Search, as a sheet over any page. It is no longer among the sidebar's things.
- A subscription source says how it is billed (`billing`).

## [0.2.0]

### Added

- Sessions by provider: a provider opens to its models, and a model used through several providers to those.
- A link to manage each subscription.
- One interface for a subscription (`SubscriptionSource`, `usageLimit`): its limits, link and place in the graphs.

### Changed

- The calendar is coloured by provider, its days are squares, and nothing is round.
- Shorter texts and tooltips. Explanations are in the tooltips.

## [0.1.0]

Replaces the Subscriptions plugin (`michalvavra.subscriptions`).

### Added

- A page with Subscriptions and Sessions, in the sidebar and as a tab of a session.
- What Pi Roam's sessions used: totals, a calendar, and a table by model, folder, weekday and time of day.
- A refresh for each provider.

### Changed

- Limits are one line each (two in a narrow place), details on hover. Radius comes first, and each model's shortest limit.
- A failed refresh keeps the last good figures and says why.
