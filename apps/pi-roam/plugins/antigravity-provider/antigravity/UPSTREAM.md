# Upstream ACP transport

- Source: https://github.com/EstebanForge/pi-roam-plugins (`packages/acp-core`, and `plugins/antigravity-provider/acp/adapter.ts`)
- Commit: `2768dd10f3055f40bf1b198eb3db4e190081d536`
- License: MIT; see `LICENSE` in this folder.

What differs here:

- Each agy process gets a private `--gemini-dir` (`agy-home.ts`). Upstream uses `~/.gemini`, whose allow rules, MCP servers and hooks act without Pi Roam's approvals.
- Pi Roam's MCP server is declared in that folder's config instead of `session/new`: its tools load eagerly, and agy's 180-second tool limit is off, since a tool may wait for an approval.
- A permission request for `call_mcp_tool` is allowed only for the `pi_roam` server.
- Usage is counted per stream call, and its total is the context size agy reports (`turn-usage.ts`). Upstream adds up whole turns, which makes the context look fuller than it is.
- Images in messages are sent. Changed tools reopen the session; a changed system prompt is sent with the next message.
- An aborted start closes its process and ends as aborted, and cleanup is registered by the worker facet.
- The generic parts for other CLIs are gone. `agy-cli.ts` and `agy-models.ts` are new.
