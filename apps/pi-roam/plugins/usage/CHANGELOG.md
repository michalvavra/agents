# Changelog

## [1.1.0]

### Added

- Model preferences, off until an Admin turns them on in the Settings of Usage: put your subscriptions in the order agents should use them, keep some to ask for first or to avoid, and allow only some models or families of a provider. Rows move by drag, by their menu and by keyboard, and open to the models selected.
- `available_models` for agents, while the preferences are on: the models to use by your order and by what is left, with the ones to ask for first and those skipped, and why. It is only a hint. Each answer leaves a small record in the conversation, for stats later: Session Info shows it, the model doesn't get it.
- How each subscription is paid for, on the page and in the preferences: a small label, SUB or API, with the full words on hover, focus and tap.
- A line below the subscriptions that says which one was refreshed last and when, also on a phone.
- Limit resets a provider has given you to use by hand: how many and when they expire, on the page, in the preferences and for agents, who can mention but not use them.
- TypeSafe, while a provider of it is signed in, with a link to its billing page. It doesn't report how much credit is left.
- `refresh` for agents takes `source`, to read one subscription alone.
- `providerKind` and `limitGroups` for a subscription's source, and `group` and `modelPrefixes` for its limits: which models each limit counts.

### Changed

- Says "Plugin" at the end of its row in the sidebar.
- Manage is an icon after Refresh, at the end of the line, and a provider's heading is one line on a phone too, in the same columns for every provider.
- Figures kept by an earlier version are shown at once and read again, however young: they don't say which models they count, so the preferences don't use them.

## [1.0.2]

### Changed

- Corners are as slight as everywhere in Pi Roam: rows, totals and Manage take those of the message input, and the calendar's days and the colour squares have none.

## [1.0.1]

### Fixed

- Sessions without a folder count again, under "No folder". When no session had one, the page said nothing was used.

## [1.0.0]

### Added

- Subscriptions: each plan's limits, when they reset, and prepaid credit left, with a refresh and a link to manage each.
- Sessions, for admins: what Pi Roam's sessions used in the last 7, 30 or 90 days, as totals, a calendar and a table by provider, model, folder, weekday and time of day.
- A link below the sidebar's Search and a tab beside a chat. The link ends with a circle of one limit: Claude's week, or the one chosen in the Settings of Usage.
- `usage` and `refresh` for agents.
- `SubscriptionSources` and `usageLimit`, for a provider's plugin to add its own subscription.
