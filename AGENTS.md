# AGENTS.md

- Do not start implementation, design work, commits, or code changes unless the user explicitly asks for them.
- Other agents may be working in the same folder. Stage only the files you changed, by path. Never run `git add -A`, `git add .`, `git stash`, `git reset --hard`, `git checkout .`, `git clean` or a force push unless the user asks for that command.

## Answers

- Keep answers short, direct and in simple words. Define jargon you cannot avoid.
- Explain a non-trivial problem or design as: the problem, a concrete example or short trace, then the solution. Say why the solution is needed and which parts are optional.
- When the user gives feedback or an analysis, say whether you agree before you say what you changed.
- No emojis or cheerful filler in code, commits, issues or PR comments.

## Code defaults

Everything below is a default. The repository always wins: its AGENTS.md, CLAUDE.md and docs, its lint and format config, and the conventions of the code around your change. Do not rewrite existing code only to match these defaults.

Adapted from [Pi's AGENTS.md](https://github.com/earendil-works/pi/blob/58ac65df2476a35430267a9d0c77fb9f9cb9a5a4/AGENTS.md).

### Working

- Read a file in full before you edit it. Do not base broad changes or audits on search snippets.
- Before you propose a fix or design, check how sibling code handles the same concern and follow it. If you deviate, say why.
- Check external APIs in the installed package instead of guessing.
- Ask before removing functionality or code that looks intentional.
- Do not preserve backward compatibility unless the user asks for it.
- Before you report, reread every changed file from top to bottom as a stranger would, then run the repository's checks.

### Structure

- One concept per file, named after it. Split by concept, never by length: a long file about one concept is fine. No files for a single helper and no grab-bag `utils` files.
- Put the public entry point first, its helpers below in the order they are used, and each constant right above its first user.
- Give each function one job. Replace a boolean parameter that switches behaviour with two functions or a tagged value.
- Inline a one-line helper that has a single call site.
- Add no options, modes or exports that nothing uses yet.
- Validate data where it enters from outside: requests, files, environment, other systems. Past that point trust the types, with no defensive checks against our own code.
- Start each file with a one-line comment saying what it is for.
- Give every export a one-line doc comment saying what it does or guarantees.
- Inline comments explain a non-obvious why, never what the next line does.

### Naming

- Use the vocabulary of the project's design and domain. Do not invent synonyms.
- Rename a symbol in the same change that alters what it does.
- Write event names, flags and error prefixes as whole literals, never assembled from parts, so that text search finds them.

### TypeScript

- No `any`. Cast only where TypeScript cannot express something you know is true, with a short comment saying why.
- Model states and results as tagged unions and switch on the tag. Do not tell members apart with `in`.
- No inline imports (`await import()`, `import("pkg").Type`). Top-level imports only.
