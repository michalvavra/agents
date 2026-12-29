# Upstream Claude Code transport

- Source: https://github.com/earendil-works/pi-claude-code
- Commit: `53f46bb5f05ac97c01f077b5bc7b6bb765ce415f`
- License: MIT; see `LICENSE` in this folder.

The files here preserve the upstream Claude Code CLI, stream-json, transcript and turn-relay implementation. The Pi Roam port:

- renames files and exported helpers with `ClaudeCode` prefixes so they remain discoverable;
- replaces TypeScript parameter properties with explicit fields for Roam's strip-only runtime;
- moves session cleanup registration to the Roam worker facet, using Roam's own pi-ai instance;
- injects the server and worker hosts' own pi-ai functions instead of bundling a second copy with dynamic imports, and resolves the helper MCP file through `pluginFile()`;
- adds `claudeCodeRoute` to model definitions so discovery routes and thinking capabilities survive JSON delivery from the server to a session worker;
- leaves Claude Code's external discovery fields, including `supportsAdaptiveThinking`, unchanged on the wire.

The standalone Pi extension entry point is intentionally not copied. `server.ts` and `worker.ts` in the plugin root provide the Roam integration instead.
