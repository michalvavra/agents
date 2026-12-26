# AGENTS.md

- Do not start implementation, design work, commits, or code changes unless the user explicitly asks for them.

## Code naming

Agents find code by text search, so:

- Give exported symbols 2-4 word names with a domain word: `sanitizeEmailHtml`, not `sanitize`.
- Use one spelling per concept. Rename a symbol in the same change that alters what it does.
- Name files after their domain: `billing-plan-config.ts`, not `config.ts`.
- Write event names, flags and error prefixes as whole literals, never assembled from parts.
