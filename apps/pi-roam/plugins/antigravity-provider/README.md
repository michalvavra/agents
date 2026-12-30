# Antigravity

Use a Google Antigravity subscription in Pi Roam through the official Antigravity CLI. Pi Roam keeps conversation history, approvals and tool execution; Antigravity only talks to the model.

## Requirements

- Pi Roam 1.12.0 or newer.
- The [Antigravity CLI](https://antigravity.google/docs/cli) (`agy`), logged in with `agy login`. Tested with 1.6.4 on macOS.

## Install and use

Add the folder `apps/pi-roam` of this repository on Pi Roam's **Plugins** page, or run `pi-roam plugin install /path/to/agents/apps/pi-roam`.
The plugin seeds **Antigravity** in Global. Its Settings show the CLI login state and **Refresh models**; pick one of its models in a session's model picker.

The CLI manages authentication. The plugin does not read, copy or store your Google credentials. To change accounts, use `agy logout` and `agy login`, then refresh the models.

`PI_ANTIGRAVITY_COMMAND` names another `agy` executable. Without it, the plugin looks on `PATH`, then in `~/.local/bin`.

## How it works

Pi Roam's tools are served to `agy acp` by an MCP server on the loopback interface, behind a random token. A tool call goes to Pi Roam, which asks for approval and runs it as for any other model.

Each agy process runs in a private temporary folder, not `~/.gemini`. Your agy permission rules, MCP servers, hooks and skills therefore don't apply in Pi Roam sessions. agy's own shell, file-writing and web tools are denied there, and other permission requests are refused. agy has to ask for every file it reads, and gets only the tool results it saved itself: its config, the rest of that folder and other sessions' folders stay closed. The folder is removed when the process ends.

## Subscriptions

The provider contributes Antigravity's usage to the [Usage](../usage/README.md) plugin: `agy usage --json` (the Gemini and Claude & GPT windows, 5 hours and weekly) and the account's plan from `agy acp`.

## Limitations

- The private folder relies on the login being in the system keychain. Where agy keeps it in a file under `~/.gemini`, sessions will ask for a sign-in.
- agy adds its own system prompt, about 12,000 tokens. Pi Roam's is sent as part of the first message.
- agy shortens a tool result over about 10 KB and saves the whole to its private folder, where the model reads on. Long results can take an extra step.
- Editing or discarding earlier messages or answers, compaction, a turn without tools, or changing tools starts a new agy process that replays the conversation as text.
- Requests count against your Antigravity quota; costs show as 0.

## Develop

In `apps/pi-roam`, with Node 26.15.1 or newer:

```sh
pnpm exec oxlint plugins/antigravity-provider
pnpm exec oxfmt plugins/antigravity-provider
pnpm run check
pnpm test
pnpm run test:live     # talks to the real CLIs, using quota
```

## Upstream and license

MIT, see `LICENSE`. The ACP transport was rewritten from [`EstebanForge/pi-roam-plugins`](https://github.com/EstebanForge/pi-roam-plugins) by Esteban, also MIT; `UPSTREAM.md` names the commit and what differs. The symbol is from [Google's press assets](https://antigravity.google/press).
