# Upstream ACP transport

- Source: https://github.com/EstebanForge/pi-roam-plugins (`packages/acp-core`, and `plugins/antigravity-provider/acp/adapter.ts`)
- Commit: `2768dd10f3055f40bf1b198eb3db4e190081d536`
- Author: [Esteban](https://github.com/EstebanForge). License: MIT; see `LICENSE`.

The transport was rewritten to Pi Roam's style from that commit: flat files beside the plugin's own, one per concept, for this one CLI. Comparing it with upstream file by file no longer works. What came from there:

| Upstream | Here |
| --- | --- |
| JSON-RPC and frame guard | `json-rpc.ts` |
| ACP client and events | `acp-client.ts`, `acp-updates.ts` |
| Tool bridge | `tool-bridge.ts` |
| Bridged and text streams | `agy-turn.ts`, `agy-conversation.ts`, `agy-session.ts`, `agy-sessions.ts`, `agy-stream.ts`, `answer-writer.ts` |
| Adapter | `agy-permissions.ts`, and the policies in `agy-turn.ts` |
| Prompt text, usage estimate, redaction | `prompt-text.ts`, `turn-usage.ts`, `secret-redaction.ts` |

What behaves differently:

- Each agy process gets a private `--gemini-dir` (`agy-home.ts`). Upstream uses `~/.gemini`, whose allow rules, MCP servers and hooks act without Pi Roam's approvals.
- Pi Roam's MCP server is declared in that folder's config instead of `session/new`: its tools load eagerly, and agy's 180-second tool limit is off, since a tool may wait for an approval.
- A permission request for `call_mcp_tool` is allowed only for the `pi_roam` server.
- Usage is counted per stream call, and its total is the context size agy reports (`turn-usage.ts`). Upstream adds up whole turns, which makes the context look fuller than it is.
- Images in messages are sent. Changed tools reopen the session; a changed system prompt is sent with the next message.
- An answer that is aborted or fails ends once its process and folder are gone.
- The worker facet owns the processes and the bridge, and closes both. The bridge answers every request of a JSON-RPC batch.
