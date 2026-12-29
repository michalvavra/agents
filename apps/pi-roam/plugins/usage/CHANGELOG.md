# Changelog

## [1.0.0]

The first version as Usage (`michalvavra.usage`). It replaces Provider stats (`michalvavra.provider-stats`): remove that plugin when you install this one. Nothing is carried over, and nothing is lost, as every figure is read again.

### Added

- Subscriptions: each plan's limits, when they reset, and prepaid credit left, with a refresh and a link to manage each.
- Sessions, for admins: what Pi Roam's sessions used in the last 7, 30 or 90 days, as totals, a calendar and a table by provider, model, folder, weekday and time of day.
- A link below the sidebar's Search that ends with the most used limit, and a tab beside a chat.
- `usage` and `refresh` for agents.
- `SubscriptionSources` and `usageLimit`, for a provider's plugin to add its own subscription.
