# Pi coding agent

Extensions (`extensions/`) and prompt templates (`prompts/`) for [Pi](https://pi.dev/).

## Setup

From the repository root, after `pnpm install`:

```bash
ln -sf "$PWD/AGENTS.md" ~/.pi/agent/AGENTS.md
ln -sfn "$PWD/apps/pi-coding-agent/prompts" ~/.pi/agent/prompts
```

Move an existing `~/.pi/agent/prompts` directory away first: `ln -sfn` puts the link inside it instead of replacing it.

The repository is a Pi package. Add it to `~/.pi/agent/settings.json`, with the absolute path for `<repo>`:

```json
{
  "packages": [{ "source": "<repo>", "skills": [] }]
}
```

`"skills": []` leaves out the package's skills, which Pi already reads from `~/.agents/skills`; loading both gives name-collision warnings.

## Extensions

- `cf-deploy-allowlist.ts`: blocks Cloudflare deployments unless allowed by `$XDG_CONFIG_HOME/pi-ext-cf-deploy-allowlist.json` (default `~/.config/pi-ext-cf-deploy-allowlist.json`). Create the policy file before enabling it: without one, the guard blocks many shell commands, not just deployments.
- `filter-output.ts`: redacts secrets (API tokens, passwords, private keys, `.env` contents) from tool results.
- `google-workspace.ts`: `/google-workspace [email]|status|logout|refresh` connects Google accounts (Radius broker by default, or your own OAuth client from `~/.pi/google-workspace/config.json` with `email`, `client_id`, `client_secret`, `scopes`). The `google_workspace` tool calls any `https://*.googleapis.com` API as a connected account, refreshes tokens itself, and returns `{ account, status, headers, bodyEncoding, body }` to codemode scripts.
- `mcp-extended/`: MCP features pi's built-in MCP support lacks. Skills over MCP: skills that servers serve as `skill://` resources (for example Cloudflare's MCP server) load as normal skills, with the files they link to cached under `~/.pi/agent/cache/mcp-extended/` and other skill files downloaded the first time `read` opens them. Elicitation: servers can ask for input in the middle of a tool call, with a form or by opening a page in the browser, for example to confirm a paid or destructive action. pi has no hook for this, so the extension patches pi's own MCP client; servers connected before it loaded need a reconnect in `/mcp`. Uses pi's `mcp.json` and MCP sign-ins. `/mcp-extended` shows status; `/mcp-extended sync` syncs skills now and reloads.
- `microsoft-365.ts`: `/microsoft-365 [email]|status|logout|refresh` connects Microsoft 365 accounts (OAuth PKCE with a public Entra app). The `microsoft_graph` tool calls Microsoft Graph as a connected account, refreshes tokens itself, and returns `{ account, status, headers, bodyEncoding, body }` to codemode scripts. Accounts are configured in `~/.pi/microsoft-365/config.json` (or `$MICROSOFT_365_CONFIG`); see below.
- `rex/`: inside a Rex terminal, adds Rex's session context (`rex __internal session-start --agent pi`), naming rules and rules for long-running work to the system prompt; the main agent names its tab and the session from its first real request (one reminder if the tab keeps its default name), while rex-subs sub-agents are told not to and blocked from renaming. The `pane_run` tool runs tests, builds, dev servers and watchers in hidden (minimized) Rex panes named `run-<name>`: a normal shell with the command typed in, reused by name, in the same floating layer rex-subs (`~/Workspace/rex-subs`) uses for its `sub-<name>` panes. Bash commands that background a job (`&`, `nohup`) are blocked.
- `save-md.ts`: `/save-md <name>` saves the latest assistant response as Markdown.
- `session-breakdown.ts`: `/session-breakdown` shows usage over the last 7/30/90 days (sessions, messages, tokens, cost by model).
- `todos.ts`: file-based todos in `.pi/todos` via the `todo` tool and `/todos` command.

## Sign in from another device

Google and Microsoft sign-in also work from another device, such as a phone or a laptop when Pi runs on a remote machine. The sign-in command prints the URL (and copies it to the clipboard). Open it anywhere and sign in. The browser then ends on a `localhost` page that does not load. Copy that page's URL from the address bar and paste it into Pi. When the browser runs on the same machine, the local callback finishes sign-in on its own.

## Microsoft 365 accounts

`~/.pi/microsoft-365/config.json` has one entry per account:

```json
{
  "accounts": [
    { "email": "you@company.com", "client_id": "<entra app id>", "tenant": "<tenant id>" },
    {
      "email": "you@other.com",
      "client_id": "<entra app id>",
      "tenant": "<tenant id>",
      "redirect_uri": "http://localhost:53134/callback",
      "scopes": ["offline_access", "User.Read", "Mail.ReadWrite", "Chat.ReadWrite"]
    }
  ]
}
```

- Required: `email`, `client_id`.
- `tenant` defaults to `common`.
- `redirect_uri` defaults to `http://localhost:53134/callback`.
- `scopes` defaults to `offline_access User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite`. `offline_access` is always added.
- Each Entra app must be a public client with the redirect URI registered.
- `$MICROSOFT_365_TOKENS_DIR` overrides the tokens directory.

## Test

```bash
pnpm run test:coding-agent
```
