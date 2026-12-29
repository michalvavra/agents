## [0.2.3]

### Changed

- Tells Provider stats that a subscription covers its answers.

## [0.2.2]

### Changed

- Gives Provider stats a link to manage the subscription.

## [0.2.1]

### Changed

- Reports its usage to the Provider stats plugin, which replaces Subscriptions.

## [0.2.0]

### Fixed

- The provider kind evolves its `cliStatus` state (a new kind version), so things made under the old contract rebind after the update.

### Added

- Settings show the CLI's version, its path, the account and the plan, each in a row of its own, below Models, Models last refreshed and Refresh models as Radius has it.
- The provider contributes Antigravity's usage to the Subscriptions overview (`agy usage --json`).

### Changed

- The status line has Radius's dot, green when signed in, and names the CLI.

## [0.1.0]

### Added

- Antigravity model provider for Pi Roam, seeded in Global, with Antigravity's symbol.
- Official Antigravity CLI login status, model discovery and refresh in Settings.
- The `agy acp` transport on session workers: Pi Roam's tools and approvals, thinking levels, images and token usage. Each agy process runs in a private folder, apart from the settings in `~/.gemini`.
