---
name: writing-for-agents
description: Write instructions that agents follow reliably. Use when creating, editing or reviewing a skill, AGENTS.md, CLAUDE.md or a prompt for another agent.
metadata:
  author: Matt Pocock (shortened)
  source: https://github.com/mattpocock/skills/tree/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/writing-for-agents
---

# Writing for agents

The goal is the same process on every run. For a skill, also read [`SKILL-MECHANICS.md`](SKILL-MECHANICS.md) about frontmatter and about model-invoked versus user-invoked skills.

## Pointers

A pointer is any line that tells the agent when to open something else: a skill description, or a line in `AGENTS.md`. Its wording decides whether the material is ever read.

- Say what it is, then when to use it. Put the most important word first.
- Give one trigger per distinct case, in the words the user really types. Drop synonyms.
- Keep it short, because it is loaded on every turn.
- If a skill does not fire, fix its description before you touch the body.
- If two descriptions could match the same request, say in both which one wins.

## Structure

Put content at the lowest level that still works:

1. **Steps** in the main file: what every run does, in order.
2. **Reference** in the main file: rules most runs need.
3. **Separate file** behind a pointer: what only some runs need.

Keep a rule, its reason and its exceptions together. Split a file when it is too long to follow, not to make it look tidy.

## Steps

End each step with a check that the agent can answer yes or no, and that covers everything: "every changed file is listed", not "review the changes".

## Wording

- Say what to do. Use "never" only for hard limits, and pair it with the right action.
- Use one known word for one idea, and repeat it (*red*, *baseline*, *draft*). Do not invent terms.
- Give one good example instead of three rules about style.
- Explain the reason when the rule looks odd. The agent then handles cases you did not list.

## Prune

Test each sentence and delete the whole sentence if it fails:

- **Would the agent do this anyway?** Then it says nothing.
- **Can it be looked up in one command?** Leave it to `package.json`, `--help` or the config. Write down only what cannot be seen: conventions, reasons, traps.
- **Is it said elsewhere?** Keep one place.
- **Is it still true?** Tool names, paths and model IDs go stale first. Say how to look them up.

## Check

Try it on a real request in a new session: does it load, and are the steps followed? For something important, ask a weak model to restate it. What it gets wrong is unclear.
