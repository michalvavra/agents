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

Add this folder on Pi Roam's **Plugins** page, or run `pi-roam plugin install /path/to/claude-code-provider`.
The plugin seeds **Claude Code** in Global. Open its Settings to see the CLI login state and choose **Refresh models**, then pick one of its models in a session's model picker.

Claude Code manages authentication. The plugin does not read, copy or store your Claude Code credentials. To change accounts, use `claude auth login` or `claude auth logout`, then refresh the provider's models.

Optional environment variables:

- `PI_CLAUDE_CODE_COMMAND`: Claude Code executable (default `claude`).
- `PI_CLAUDE_CODE_CONFIG_DIR`: passed to Claude Code as `CLAUDE_CONFIG_DIR`.
- `PI_CLAUDE_CODE_POWERSHELL`: PowerShell executable for a `.ps1` command on Windows.

## Model discovery, privacy and billing

The provider asks the installed Claude Code CLI for the account's selectable model catalog at startup and when you choose **Refresh models**. As in the upstream extension, this probe allows Claude Code's normal feature-flag, catalog and usage telemetry so models are not hidden. It sends no conversation history or generation request. Set `DISABLE_TELEMETRY=1` before starting Pi Roam to opt out; this can reduce the discovered catalog. Inherited `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `DO_NOT_TRACK` and `DISABLE_GROWTHBOOK` settings are preserved.

This provider is experimental. Requests count against your Claude subscription's usage quota and rate limits; they are not separate or unlimited usage. Anthropic may change whether `claude -p` and third-party usage are included in a subscription or billed separately. See the [upstream README](https://github.com/earendil-works/pi-claude-code#usage-and-billing) for current details.

## Subscriptions

The provider contributes Claude's usage to Provider stats: the plan limits Anthropic's usage endpoint reports for Claude Code's sign-in (5 hours, weekly, scoped weekly), with the plan.

## Limitations

- Branching, editing earlier messages or changing settings mid-conversation can start a fresh Claude Code process that replays the conversation. The next response can be slower and use more quota.
- Complex tool schemas (`nullable`, `oneOf`, `allOf`, `anyOf`) may be simplified before Claude sees them.
- Adding or removing tools mid-conversation keeps the prompt cache only on supported models.
- Windows PowerShell 5.1 can mangle quoted arguments from a `.ps1` launcher. Use PowerShell 7 or `claude.cmd`.

## Develop

```sh
npm install --ignore-scripts --install-links
npm run format
npm run check
npm test
```


## Upstream and license

The stream-json transport in `claude-code/` comes from [`earendil-works/pi-claude-code`](https://github.com/earendil-works/pi-claude-code), commit `53f46bb5f05ac97c01f077b5bc7b6bb765ce415f`, under the MIT license in `claude-code/LICENSE`. The Roam provider kind, live catalog, Settings and worker registration are new. The port also makes the transport compatible with Roam's strip-only TypeScript runtime and carries discovered route metadata in each model definition. See `claude-code/UPSTREAM.md`.
