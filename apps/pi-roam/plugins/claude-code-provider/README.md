# Claude Code

Use a Claude Pro or Max subscription in Pi Roam through the official Claude Code CLI. Pi Roam keeps conversation history, approvals and tool execution; Claude Code only talks to the model.

## Requirements

- Pi Roam 1.12.0 or newer.
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code), installed and on your `PATH`:

  ```sh
  npm install -g @anthropic-ai/claude-code
  ```

- A Claude subscription logged in with `claude auth login`.

## Install and use

Install the repository this plugin is in on Pi Roam's **Plugins** page, or with `pi-roam plugin install`. The plugin seeds **Claude Code** in Global. Its Settings show the CLI's version, path and login. Choose **Refresh models** after you install Claude Code or log in, then pick one of its models in a session's model picker.

A refresh keeps the models you already have until the new list is there, also when it fails. The last list is kept in Pi's cache folder for the next start, with your plan's name but not your account. Logging out removes it.

Optional environment variables:

- `PI_CLAUDE_CODE_COMMAND`: Claude Code executable (default `claude`).
- `PI_CLAUDE_CODE_CONFIG_DIR`: passed to Claude Code as `CLAUDE_CONFIG_DIR`.
- `PI_CLAUDE_CODE_POWERSHELL`: PowerShell executable for a `.ps1` command on Windows.
- `PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS`: set to `1` to let requests use paid usage credits (see "Billing").

## Your login

Claude Code manages authentication. To change accounts, use `claude auth login` or `claude auth logout`, then refresh the provider's models.

- **Model requests** run inside the Claude Code CLI, on its own login. The plugin never reads the credential for them. The headers of each request do pass through the plugin's relay on this machine.
- **Usage figures** need the credential. To show your plan's limits, the plugin reads Claude Code's OAuth token from `.credentials.json` in its configuration folder or, for the default folder only, from the macOS keychain. It sends the token to Anthropic's usage endpoint and nowhere else, and never stores or logs it.

With `CLAUDE_CONFIG_DIR` set and no credentials file in that folder, the usage can't be read. The plugin doesn't fall back to the keychain, whose item belongs to the default folder's account.

An inherited `ANTHROPIC_API_KEY` is not passed to Claude Code. Other variables that change its login or backend (`ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, Bedrock, Vertex, Foundry) are refused with an error.

## Model discovery and privacy

The plugin asks the installed CLI for the account's models at startup and when you choose **Refresh models**. This probe allows Claude Code's normal feature-flag, catalog and usage telemetry, because models are hidden without it. It sends no conversation and no generation request. Set `DISABLE_TELEMETRY=1` before starting Pi Roam to opt out, which can shorten the list. Inherited `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `DO_NOT_TRACK` and `DISABLE_GROWTHBOOK` are kept too. Conversations always run with that traffic off.

## Billing

This provider is experimental. Requests count against your Claude subscription's usage quota and rate limits. Anthropic may change whether `claude -p` and third-party usage are included in a subscription or billed separately. See the [upstream README](https://github.com/earendil-works/pi-claude-code#usage-and-billing) for current details.

When Claude Code reports that an answer was charged to usage credits instead of your plan, the turn fails and Pi stops, so the agents send no more. That answer is already charged. `PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS=1` allows it.

The provider also gives the usage plugin your plan and its limits: 5 hours, weekly, and weekly for single models. It also tells how many limit resets you can use by hand and when they expire. It never uses one, and doesn't keep their ids.

## Limitations

- Branching, editing earlier messages or changing settings in the middle of a conversation starts a new Claude Code process that replays the conversation. So does every tool call. That response can be slower and use more quota.
- Pi Roam's **Keep cache warm** doesn't apply: its refresh requests would end the process your next message continues, so the models have no prompt cache settings.
- Complex tool schemas (`nullable`, `oneOf`, `allOf`, `anyOf`) may be simplified before Claude sees them.
- Adding or removing tools in the middle of a conversation keeps the prompt cache only on models that support it.
- Windows PowerShell 5.1 can mangle quoted arguments of a `.ps1` launcher. Use PowerShell 7 or `claude.cmd`.

How it works inside is in `docs/architecture.md`.

## Upstream and license

The transport was rewritten in Pi Roam's style from [`earendil-works/pi-claude-code`](https://github.com/earendil-works/pi-claude-code), by Armin Ronacher, also MIT; `UPSTREAM.md` names the commit and what differs. License: MIT, see `LICENSE`.
