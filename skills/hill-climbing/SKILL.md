---
name: hill-climbing
description: Raise one draft to its best version through scored rounds with other models, where you edit, they score again, and only improvements are kept. Use when the user says hill-climb or hillclimb (often misspelled, e.g. "hillcimb"), or wants something iterated until it is really good. For a single review or a second opinion, use rex-subs.
---

# Hill-climbing

One target, one goal, one score that has to go up. You are the only editor. The reviewers keep their memory between rounds, so they judge whether their problems were really fixed.

Loop: **baseline score → fix → score again → keep it or roll back**.

This is different from `rex-subs`, where models answer once and you merge the answers. If the user only wants opinions, findings or research, use that. If they said "hillclimb", use this one.

## Is it worth a climb?

- **Good fit:** something many people will read or that will be reused, such as a brief, ticket, postmortem, artifact, plan, skill or prompt. If the user did not ask for a climb, offer it in one line and wait.
- **Poor fit:** say why in one line and name the better way. Still climb if the user wants it.
  - Unclear goal: ask the user first.
  - Facts in doubt: check the sources first. Reviewers cannot fix wrong facts.
  - Code with tests: the tests are the score.
  - New design: get 2-3 approaches with `rex-subs`, pick one, then climb it.

## Modes

| Mode | For | Reviewers | Rounds |
|---|---|---|---|
| Short | an email, message, comment, or ticket title and body | 1 | 1, plus a second only if the score is below 8 |
| Full | everything else | 2, from different model families | 2, at most 3 |

## 1. Set up

Work in `/tmp/hillclimb/<name>/`, never in the repo, so that another agent can resume:

- `state.md`: target path, reader, goal, rubric, mode, model IDs, score per round, best round, open block IDs, next step. Update it after every step.
- `facts.md`: what must stay true.
- `sessions/`: one Pi session per reviewer for the whole climb.
- `round-N/`: a snapshot of the target, `prompt.md`, one reply per model, and `applied.md` (fixes applied, and fixes skipped with the reason).

Pick 3-4 rubric points and keep them for the whole climb:

- **Text:** the reader gets it in 60 seconds · simple words · no filler · facts unchanged
- **Message:** clear request or answer · right tone · nothing left to cut
- **Ticket:** clear title · problem and done-when are clear · no invented solution
- **Code:** correct · simple · follows the repo's conventions
- **Skill or prompt:** clear trigger · steps can be followed · a weak model restates it correctly

Models: use those the user named. Otherwise take them from `jq -r '.enabledModels[]' ~/.pi/agent/settings.json`, with reviewer 1 from another family than yours. Never write a model ID from memory. `antigravity/*` models need extensions, so never pass `-ne`. `pi auth check` can say `not_ready` for them even when they work, so test with `pi -p --model <id> "ok"`. If that fails, tell the user before you switch provider.

## 2. Run a round

Snapshot the target and write the prompt:

- **Round 1:** a score from 1 to 10 for each rubric point and overall, then at most 5 concrete fixes, most important first. No edits.
- **Later rounds:** which earlier fixes worked, the new scores on the same rubric, then at most 3 remaining fixes, or "none".

Start all reviewers in parallel, one pane each:

```sh
d=/tmp/hillclimb/<name>; n=1; who=neon; model=<id from scope>
rex run -b "$REX_BLOCK" --split right --focus=false --keep-open --label "climb-r${n}-${who}" --cwd "$d" --json -- \
  bash -o pipefail -c "pi -p --session-dir sessions --session-id $who --no-skills --no-context-files --tools read \
    --model $model @round-$n/<target> @facts.md \"\$(cat round-$n/prompt.md)\" | tee round-$n/$who.md" \
  | jq -r '.block_ids[0]'
```

Record the block IDs, then run `rex wait --for 10m <blockId>` for each. A non-zero exit means that reviewer failed: leave its pane open and tell the user. Close each finished pane with its own `rex block close <id>`. Outside Rex, run the same `pi -p` commands one after another.

For a skill or prompt, also run the weakest model in scope as a **reader**, with a new `--session-id` every round. Ask it: "In 5 bullets, what does this tell you to do? What is unclear?" It does not score.

## 3. Keep or roll back

1. Compare the overall score, averaged over the reviewers, with the best round so far.
2. Higher: this version is the new best. Lower: restore the best snapshot, and try a different fix or stop.
3. Apply the fixes you agree with. Skip those that break `facts.md`, add length without value, or are only taste. Log both kinds in `applied.md`.
4. Stop when the reviewers say "none", the score did not rise, or the mode's round limit is reached.

Never report a version that was not scored as if it was. If you applied small fixes after the last round, say so.

## 4. Report

Give the score path (for example 6.5 → 8 → 9), the 3 changes that mattered most, any reviewer advice you rejected and why, and the path to `/tmp/hillclimb/<name>/`. For a short message, show the final text. Otherwise link the file.
