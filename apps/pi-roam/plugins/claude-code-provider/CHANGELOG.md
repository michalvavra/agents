## [0.4.3]

### Fixed

- The thinking level you choose is the one Claude answers with. Until now newer models thought at medium whatever was chosen, because Claude Code marks an effort of its own on the conversation and that mark wins. In an open conversation the fix works from the next message on.
- A new level in the middle of a conversation keeps the prompt cache, and waits while Claude is still calling tools for the last message.
- Claude Code's own later reminders no longer change what an earlier request had, so the prompt cache is hit more often. A new date is told once and stays; its other hints are left out.
- Haiku 4.5 and other models without adaptive thinking get a budget of tokens to think with, by the level chosen. Until now they got an effort, which they don't take, and no budget.
- A request too large for Anthropic (HTTP 413), as with many images, compacts the conversation instead of ending the turn with an error.
- A tool call whose arguments Claude cut off or wrote wrong no longer looks like a lost connection, which Pi asked again for in vain. Claude hears what was wrong and can correct it.

### Changed

- An answer remembers more about its request. An older version of the plugin can still open the conversation, but Claude may lose the thinking of the answers made since then.

## [0.4.2]

### Added

- Usage knows which models each of Claude's limits counts, for its model preferences: the weekly limit of a single model counts that model alone.
- Usage shows the limit resets Anthropic has given you to use by hand, if you have any.
- Says "Plugin" at the end of its row in the sidebar.

## [0.4.1]

### Fixed

- Another program on this machine could end a session's work with one malformed request to the plugin's local address, without knowing its secret part. Such a request is now refused.
- Keys, tokens and passwords are taken out of what Claude Code or Anthropic says when something fails. Until now they could appear in Settings, in logs and in the errors a conversation keeps. An unknown kind of secret can still get through.
- Turning the plugin off or applying an update no longer waits up to 20 seconds for a slow login check, and starts no Claude Code process just to end it.

## [0.4.0]

### Fixed

- Keeping the prompt cache warm no longer ends the Claude Code process the next message would continue. The models have no prompt cache settings any more.
- A refresh keeps the models offered until the new list is there, also when it fails.
- A refresh finishes even when the person or page that asked for it is gone.
- With a `CLAUDE_CONFIG_DIR` of its own and no credentials file there, the usage is no longer the default account's from the macOS keychain.
- An open page hears the CLI's status after a start or an apply, instead of staying on "Checking Claude Code…".
- After an apply or a restart, the models listed last are there at once, from Pi's cache folder. Before, only a few built-in ones were until Claude Code answered, so a turn on another model could end with "Model not available". A logout or a missing Claude Code forgets the list.
- Settings say how to install a missing Claude Code instead of asking for a login, and offer Refresh models before a login too.

### Changed

- The transport is rewritten in Pi Roam's style. Stored sessions, settings and model ids stay as they are.
- An apply of the plugin, and turning it off, ends every Claude Code process it started. Before, only those kept for a next message ended, and the others finished their turn on the old code. Pi sends an interrupted turn again, to a new process. If it had reached Anthropic, it can count against the plan twice.
- The README says which part reads Claude Code's credential: the usage figures.

## [0.3.3]

### Changed

- Tells Provider stats that a subscription covers its answers.

## [0.3.2]

### Changed

- Gives Provider stats a link to manage the subscription.

## [0.3.1]

### Changed

- Reports its usage to the Provider stats plugin, which replaces Subscriptions.

## [0.3.0]

### Fixed

- The provider kind evolves its `cliStatus` state (a new kind version), so things made under the old contract rebind after the update.

### Added

- Settings show the CLI's version, its path, the account and the plan, each in a row of its own.

### Changed

- The status line has Radius's dot, green when signed in, and names the CLI.

## [0.2.4]

### Changed

- Says "Custom provider" instead of "Plugin" beside its name among the model providers in Settings.
- Settings show the CLI's version, its path, the account and the plan, each in a row of its own, below Models, Models last refreshed and Refresh models as Radius has it.
- The provider contributes Claude's usage to the Subscriptions overview (Anthropic's usage endpoint with Claude Code's sign-in).
- The plugin depends on `michalvavra-subscriptions` (`file:../subscriptions`): run `npm install --ignore-scripts --install-links` here too.

## [0.2.3]

### Changed

- Says "Plugin" beside its name among the model providers in Settings.

## [0.2.2]

### Added

- Claude's symbol as the provider's icon.

## [0.2.1]

### Changed

- Shown as "Claude Code". A provider seeded before keeps its name until renamed.

## [0.2.0]

### Changed

- No "Default (…)" row: the model it stood for is listed by its own name. A session still set to it needs another model.

## [0.1.0]

### Added

- Claude Code provider model-provider kind for Pi Roam, seeded in Global.
- Official Claude Code CLI login status, model discovery and refresh in Settings.
- The upstream stream-json transport on session workers, with route metadata preserved across Roam's server/worker boundary.
- Prompt cache settings and warm Claude process cleanup.
