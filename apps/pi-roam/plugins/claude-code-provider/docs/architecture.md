# How the Claude Code provider works

Pi Roam sends every Claude request through the official Claude Code CLI over its `stream-json` protocol. Pi Roam owns the conversation, the approvals and the tools; Claude Code only talks to the model.

## Parts

- **The server** (`server.ts`) serves the seeded provider and one live catalog (`claude-catalog.ts`): the CLI's status and the models it lists. Each model definition carries a `claudeCodeRoute`: the name Claude Code takes for the model and what Anthropic accepts for it.
- **A session's worker** (`worker.ts`) turns a request into a Claude Code turn and translates the answer back (`claude-stream.ts`). It runs the turn in a pool of processes (`claude-process-pool.ts`).

## The catalog

A refresh checks `claude auth status` and the version, then asks Claude Code for its model picker's rows. It is shared: a second caller joins the one under way, and a caller who leaves doesn't stop it. It ends with the catalog itself or after 60 seconds.

The last list Claude Code gave is kept in Pi's cache folder (`claude-catalog.ts`), with the plan but not the account. After an apply or a restart the catalog starts from it, so a turn finds its model before the first check ends. A logout or a missing CLI forgets it.

The built-in list is offered only while no list is held. A refresh under way, a failed one or an unreadable status keeps the models. A logout or a missing CLI takes them away.

The definitions have no `promptCache` lifetimes. With them Pi Roam would keep caches warm by repeating the last request with `maxTokens: 1`. No warm process can continue that request, so it would end the one the next message needs.

## Credentials

Claude Code owns its login and uses it for every model request. `claude-usage.ts` is the only part that reads the OAuth credential, for one request to Anthropic's usage endpoint.

Processes don't inherit `ANTHROPIC_API_KEY`. Variables that change the login or the backend are refused, so neither the account nor the billing changes silently.

## Usage credits

Claude Code reports the plan's limits with each turn. An answer charged to usage credits fails the turn, unless `PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS` is set. Anthropic's refusals that ask for credits become the same kind of error. Each says "billing", the word that keeps Pi's retry logic from sending the request again.

## Processes

A process that answered can answer the next message of the same conversation. It is used only for an exact continuation with the same settings. At most two wait, for at most five minutes. After a tool call none is kept: Claude Code already holds the inert tool's denial where Pi has the real result. Nor is one after Claude Code reported an error of its own about an answer that counts, such as one cut off at a limit.

A warm process that fails before it showed or sent anything is replaced once by a new one. Closing the plugin ends every process.

## Tools

Claude Code sees Pi's tools through an inert MCP server (`inert-mcp.mjs`) that lists them and denies every call. The model's tool call goes back to Pi, which makes it. A tool name Claude Code doesn't take gets a stable alias. Schemas are simplified where Anthropic needs it.

## The turn relay

Each process gets an `ANTHROPIC_BASE_URL` on loopback, under a random path. The relay (`turn-relay.ts`):

- forwards one request a turn and refuses others. Claude Code would otherwise ask again after a tool call;
- captures the answer before Claude Code processes it, with signed thinking, usage and the stop reason. An answer that is whole counts even when Claude Code reports an error after it;
- rebuilds the request from Pi's history (`request-rewrite.ts`). Claude Code's reminders are dropped. Its copies of images stay, since it may have made them smaller. A request that no longer matches Pi's history fails;
- keeps the request's prefix the same from turn to turn, so the prompt cache hits: what Pi doesn't have itself is only ever added at the request's end, stored with the answer and repeated at the same place later. That is the environment message, a new date and a new effort. The conversation has at most two cache breakpoints;
- drops Claude Code's other later reminders. Only before answers stored by an older version they stay, as those were signed after them;
- marks the effort asked for. Claude Code marks one of its own on the environment message, and a mark outranks the request's own effort. The first request's mark becomes the one asked for; a changed effort is a new mark at the end. Between tool calls the turn keeps its effort, also when a compaction removed the mark. On models that take marks the request's own effort is always `low`, as it is part of the cached prompt. Without thinking no mark is sent, but the stored ones stay stored;
- puts Pi's later system messages and tool changes where they happened, on models that support it;
- ends the connection to Anthropic when the turn is cancelled.

## Replay

An answer's native form is stored in its diagnostics and sent back as it was, because Anthropic checks the signatures of thinking. It is used only while the answer is unchanged and the model is the same.

Version 2 of this carrier also holds the system messages its request ended with. Version 1 doesn't say, and is never rewritten.

A compaction changes what came before an answer that stays. Models that take effort marks are told to drop thinking whose history changed (`block_binding`) instead of refusing the request.

Replayed answers name the model that gave them. Claude Code drops signed thinking it can't attribute to the running model. If a future version changes that, requests carry no thinking in their history, and runs take more, smaller steps.

## Errors

What Claude Code or Anthropic says is redacted before it is shown, logged or stored (`shared/secret-redaction.ts` of the repository), and only then cut to length.

Claude Code's own retries are off, so Pi's are the only ones, and Pi decides by the error's words. `turn-outcome.ts` makes them. Its table of tests holds each wording together with whether Pi retries it.

A full context, or a request too large for Anthropic (HTTP 413), is named so that Pi compacts the conversation. A tool call whose arguments are broken or cut off is no error of the turn: Pi gets it with `argumentsError`, and Claude hears what was wrong.
