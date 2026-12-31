# Development Rules

The relevant parts of [Pi's AGENTS.md](https://github.com/earendil-works/pi/blob/main/AGENTS.md), copied from [commit 58ac65d](https://github.com/earendil-works/pi/blob/58ac65df2476a35430267a9d0c77fb9f9cb9a5a4/AGENTS.md). Commands and paths are this folder's.

## Conversational Style

- Keep answers short and concise
- No emojis in commits, issues, PR comments, or code
- No fluff or cheerful filler text (e.g., "Thanks @user" not "Thanks so much @user!")
- Technical prose only, be direct
- Use concise, clear, simple language. Define unavoidable jargon before using it.
- Explain non-trivial designs and problems as: problem, concrete example or short trace, then solution. State why the solution is necessary and distinguish it from optional complexity.
- Prefer concrete behavior and small illustrations over abstract summaries, dense terminology, or unexplained lists of changes.
- When the user asks a question, answer it first before making edits or running implementation commands.
- When responding to user feedback or an analysis, explicitly say whether you agree or disagree before saying what you changed.

## Code Quality

- Read files in full before wide-ranging changes, before editing files you have not fully inspected, and when asked to investigate or audit. Do not rely on search snippets for broad changes.
- Before recommending a fix design, check how sibling implementations (other plugins here, Pi Roam's own in `../../node_modules/@earendil-works/pi-roam/plugins/`) handle the same concern, and follow that pattern. If you deviate, say why.
- No `any` unless absolutely necessary.
- Never tell the members of a typed union apart with `in` (`"report" in entry`): make it a tagged union (a `kind` field) and switch on the tag. `in` is only for values of unknown type at a trust boundary (wire input, files, Node errors), for feature detection, and for stored or frozen wire formats that a version bump would have to change (say so in a comment).
- No runtime checks of values whose types TypeScript already guarantees (no `typeof`/`instanceof`/`Array.isArray`/shape guards on typed parameters, typed callback results or typed declarations). Validate only at decided trust boundaries (wire input, schema-checked arguments and params).
- Never compare values by serializing them (`JSON.stringify`, canonical JSON, a joined text key): it allocates on every comparison, also when nothing changed. Compare by identity where the value is shared, else field by field (a set of names: same size and each name in the other). Where a text key is unavoidable (a `Map` key), build it once and keep it.
- Inline single-line helpers that have only one call site.
- Check node_modules for external API types; don't guess.
- **No inline imports** (`await import()`, `import("pkg").Type`, dynamic type imports). Top-level imports only.
- Never remove or downgrade code to fix type errors from outdated deps; upgrade the dep instead.
- Always ask before removing functionality or code that appears intentional.
- Do not preserve backward compatibility unless the user asks for it. Stored data is the exception: once a version ran somewhere, its stored data changes only by a version and a migration, with a test that opens the old store.

## Code Style

Binding for the plugins, `shared/` and their tests, when writing and when reviewing.

- Files: one concept per file, named after it; no one-helper files, no grab-bag files. First line: a comment saying what the file is for. Order: imports, exported types, then the public entry point first and its helpers below it in the order they are used; constants right above their first user. A blank line between top-level declarations. Split files by concept, never by size: one concept may take a long file (up to about 1,000 lines is fine); a second concept in a file is the reason to split.
- Functions: every export has a one-line doc comment saying what it does or guarantees. Inline comments explain a non-obvious why (cost, race, decided rule), never what the next line does. Short functions with one job (about 40 lines needs a reason; one `switch` over a tagged union is fine). No boolean flag parameters that switch behaviour: two functions or a tagged value. Never write the same lines twice. Context last: required args, then `context`/`ctx` (always required; optional only on error-reporting paths), then optional args.
- Types and checks: tagged unions for every state and result. Casts only where TypeScript cannot express a decided invariant, each with a short why. Every remaining runtime check names the trust boundary it serves (wire input, schema-checked params and arguments). Same-host values are plain data, immutable by convention: never copied, frozen or walked to enforce it. No defensive code against broken adapters, callers or our own modules.
- Cost and memory: no hot-path work a decision did not ask for (walks, copies, compilations, per-call allocations). Caches are `WeakMap`s keyed by their owner, each with a GC test; no module-level strong caches.
- Names and API: Pi Roam's vocabulary (`thing`, `kind`, `facet`; see `../../node_modules/@earendil-works/pi-roam/docs/names.md`), no invented synonyms. Export only what another file needs. No dev or test modes, no unrequested options.
- Tests: one test file per source file, one `describe` per mechanism. A slow file's `describe` blocks may be split into sibling `<source>-<topic>.test.ts` files, shared helpers in the existing support files.
- Before reporting: re-read every changed file top to bottom as a stranger would; each file must be understandable without jumping around. Then `pnpm -w run check` and the tests of what you changed.

## Plugins

- Put each plugin in `plugins/<name>/`. Plugins share this folder's `package.json` and have none of their own.
- Use `michalvavra.*` for plugin and kind ids, for example `michalvavra.claude-code-provider`.
- This repository is public: keep company names, accounts and private data out of it.

## Plugin icons

- Give a plugin for a brand that brand's own symbol (not the wordmark), taken from its press kit as SVG and used as the kind's `icon` in `web.tsx`.
- Draw it in one colour like Pi's other icons: `fill="currentColor"`, no brand colours or background, square `viewBox`, sized with `--semantic-dimension-size-icon`. Example: `plugins/microsoft-365/microsoft-365-symbol.tsx`.
- Look for the brand's own one-colour version first. Without one, if colours are what separates the symbol's parts, cut thin gaps between them. Look at it at 20px on light and dark.
- `icon` in `plugin.json` takes only a name from Pi Roam's built-in set. Pick the closest; the check warns about an unknown one.

## Reviews

- When reviewers (subagents or other sessions) report while others are still reviewing, do not summarize or relay their findings piecemeal. Wait until every report is in, then give one report that covers all of them.

## Commands

- After code changes (not docs), and before every commit: `pnpm -w run check` (full output, no tail). It adds oxlint and oxfmt to this folder's own `check`; `pnpm -w run format` fixes the formatting. Fix all errors, warnings, and infos before committing, except the warnings that a dashed plugin name reads `_` in tool names: the names stay. Does not run tests.
- After a code change run the suites it needs ("Tests").
- If you create or modify a test file, run it and iterate on test or implementation until it passes. One file, from this folder:
  `node --import @earendil-works/pi-roam/v1/testing/register --test --test-timeout=120000 plugins/<plugin>/test/<file>`
  A page test (`.test.tsx`, `.page.ts`): `node scripts/run-page-tests.ts <file>`, with `--test-name-pattern=<pattern>` for some of its cases.
- Before writing a test read the first page of `../../node_modules/@earendil-works/pi-roam/docs/testing.md`: which kind, and what makes it good and fast.
- Never run `pnpm run test:live` unless requested by the user: it uses the real CLIs and their quota. Other tests use no real provider APIs, keys, or paid tokens.
- Never wait with `sleep N` for a command to finish: start it in the background, keep its pid and a log, and wait on the effect, always under a timeout, then read the log. A fixed sleep either wastes the time or wakes too early.
- For ad-hoc scripts, `write` them to a temp file (e.g. `/tmp`), run, edit if needed, remove when done. Don't embed multi-line scripts in `bash` commands.

## Tests

A test file's ending says which command runs it:

| Ending | Command | What belongs there | When to run it |
| --- | --- | --- | --- |
| `.test.ts` | `pnpm test` | Pure rules, `kindServer`, one shared server, a fast fake process | After every change |
| `.process.ts` | `pnpm run test:process` | Whole servers with workers, applies, restarts, real process trees | A plugin's transport, storage, approvals or server part changed, and before a release |
| `.test.tsx`, `.page.ts` | `pnpm run test:page` | Components; the whole app | A `.tsx` or `.css` changed |
| `.live.ts` | `pnpm run test:live` | The real CLIs | Only when the user asks |

- No test may reach the person's home folder. The first import of a `.test.ts`, `.process.ts` or `.page.ts` is `"../../../shared/test-home.ts"` (`"./test-home.ts"` in `shared/`). A `.test.tsx` has the head line `// roam-test: server shared/page-server.ts`.
- `scripts/check-tests.ts`, part of `check`, fails for a file without that line, and for one beside the tests that no command runs and no other file names.
- Component tests share a server while nothing is left on it. `// roam-test: keeps no state` in a plugin's `server.ts` allows that: it promises that no page case sees what the server's memory kept from another. A row or file a case leaves costs the next one a new server, so undo it at the case's end where that is one call. `PI_ROAM_KEPT_SERVERS=log` prints why a server wasn't kept; a failure that `PI_ROAM_KEPT_SERVERS=off` cures is a leak between cases.

## Dependencies

- Treat npm dep and lockfile changes as reviewed code. Dev dependencies stay pinned to exact versions.

## Git

Multiple pi sessions may be running in this cwd at the same time, each modifying different files. Git operations that touch unstaged, staged, or untracked files outside your own changes will stomp on other sessions' work. Follow these rules:

Committing:

- Only commit files YOU changed in THIS session.
- Stage explicit paths (`git add <path1> <path2>`); never `git add -A` / `git add .`.
- Before committing, run `git status` and verify you are only staging your files.
- Message format: `{feat,fix,docs,refactor,test,style,chore}[(pi-roam,<plugin>)]: <commit message> (optionally multiple lines)`. Message is informative and concise.

Never run (destroys other agents' work):

- `git reset --hard`, `git checkout .`, `git clean -fd`, `git stash`, `git add -A`, `git add .`.

If rebase conflicts occur:

- Resolve conflicts only in files you modified.
- If a conflict is in a file you did not modify, abort and ask the user.
- Never force push.
