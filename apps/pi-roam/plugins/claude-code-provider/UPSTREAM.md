# Upstream Claude Code transport

- Source: https://github.com/earendil-works/pi-claude-code
- Commit: `53f46bb5f05ac97c01f077b5bc7b6bb765ce415f`
- Author: Armin Ronacher. License: MIT; see `LICENSE`.

The plugin was rewritten to Pi Roam's style from that commit. No upstream file is left as it was, so an upstream change is ported by hand. This is where each upstream part went:

| Upstream | Here |
| --- | --- |
| The CLI: status, discovery, environment | `claude-cli.ts`, `claude-discovery.ts`, `claude-environment.ts`; starting and ending processes is the repository's `shared/cli-process.ts` |
| The CLI: processes and their reuse | `claude-process.ts`, `claude-process-pool.ts`, `native-event-queue.ts` |
| The CLI: errors and results | `turn-outcome.ts`, `claude-billing.ts` |
| The CLI: the request rewrite | `request-rewrite.ts`, `cache-breakpoints.ts` |
| The turn relay | `turn-relay.ts`, `anthropic-capture.ts` |
| The transcript | `replay-frames.ts`, `replay-carrier.ts`, `claude-tools.ts` |
| The stream | `claude-stream.ts`, `stream-translator.ts` |
| The model catalog | `claude-models.ts` |
| The inert MCP server | `inert-mcp.mjs` |

What sessions store is upstream's and must stay readable: the API id `claude-code-stream-json`, the model ids, and the diagnostics `claude-code.native-assistant.v1` (carrier versions 1 and 2; upstream reads only 1), `claude-code.turn-relay` and `claude-code.rate-limit`.

The idea to mark the effort per message and to keep everything sent before as it was comes from nazzysar; no code was copied.

Not taken over: the Pi extension's entry point, its login check and its OAuth marker. Pi Roam's `claude-provider.ts` and `claude-catalog.ts` do that on the server.
