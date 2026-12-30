## [0.2.7]

### Added

- Usage knows which models share a limit, for its model preferences: the Gemini ones, and the Claude and GPT ones.
- Says "Plugin" at the end of its row in the sidebar.

## [0.2.6]

### Security

- The model can read only the long tool results agy saved for it. Before, it could read other files without anyone being asked: agy's config with the key to Pi Roam's tools, and other sessions' folders. Tools called with that key still went through Pi Roam like the model's own.

### Fixed

- After an earlier message or answer was edited or discarded, or a turn ran without tools, agy gets the conversation as it is now. Before, it could answer from the old one.
- Settings offer Refresh models before the CLI is installed or logged in, as their text says.
- Settings no longer say "Logged in" when a check failed before it could tell. They say that the sign-in can't be read, and why.

## [0.2.5]

### Fixed

- A turn under way when the plugin is updated is asked again and answered. Before, it stopped with "ACP client closed".
- The models stay offered after an update or a restart while the CLI is still checked: the last list is kept in Pi's cache folder. Before, a turn or a new message in those seconds ended without an answer.
- An open Settings page follows the CLI's status also when agy names no version, account or plan.

## [0.2.4]

### Fixed

- Updating the plugin closes its loopback tool server and every agy process, one-off requests included. Before, each update left a server behind.
- Refresh models goes on when the page that asked for it is closed.
- An aborted or failed answer ends once its agy process and private folder are gone.
- An agy process that died between messages is replaced instead of failing the next one.
- The tool server answers every request of a batch, refuses too large ones with an error, and tries again after it couldn't start.
- A CLI installed as a `.cmd` file starts on Windows.
- Errors from `agy usage` are redacted.

### Changed

- The code follows Pi Roam's own plugins: flat files, one per concept.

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
