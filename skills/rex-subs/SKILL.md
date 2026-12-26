---
name: rex-subs
description: Ask other models once, in parallel Rex panes, and merge their answers. Use for "review with opus and fable", "ask neon", "discuss it with fable", code reviews by other models, second opinions, and splitting research between models. Nothing is scored or repeated; to improve one draft over several rounds, use hill-climbing.
---

# Rex subagents

Fan out, then merge: every model answers once, on its own, and you combine the answers. The output is findings, opinions or research, not an edited draft. If the user says "hillclimb" or wants a draft improved until it is good, use `hill-climbing`.

Each subagent is a `pi -p` run in its own labelled Rex pane beside your block. The user can open a pane to watch it. You wait for the panes, then read their replies from files.

## 1. Pick models

- Use the models the user named. Otherwise use 1-2 from the Pi scope, at least one from another family than you.
- Get IDs from `jq -r '.enabledModels[]' ~/.pi/agent/settings.json`. Never write a model ID from memory.
- `antigravity/*` models need extensions, so never add `-ne`.

## 2. Write the prompt and state

Put everything in `/tmp/rex-subs/<name>/` (`<name>`: 2-4 word kebab-case task, e.g. `egm-code-review`), never in the repo. Run `mkdir -p` on it first:

- `prompt.md`: the task. For a review: the target files or folders, the rubric, the output shape (at most N findings with severity, `file:line`, why, fix), "verified by reading only, no nitpicks", and "read-only, do not edit".
- `state.md`: target, model IDs, block IDs, next step. Another agent must be able to resume from it.

## 3. Start all subagents at once

```sh
d=/tmp/rex-subs/<name>; cwd=$(git rev-parse --show-toplevel)   # or $d when there is no repo
for pair in opus=<id from scope> fable=<id from scope>; do
  who=${pair%%=*}; model=${pair#*=}
  rex run -b "$REX_BLOCK" --split right --focus=false --keep-open --label "$who" --cwd "$cwd" --json -- \
    bash -o pipefail -c "pi -p --session-dir $d/sessions --session-id $who --no-skills --no-context-files \
      --tools read,grep,find,ls --model $model \"\$(cat $d/prompt.md)\" | tee $d/$who.md" \
    | jq -r '.block_ids[0]'
done
```

- `--cwd` is the repo root when subagents must explore code; say in `prompt.md` which paths to focus on. With no repo, use `$d` and attach inputs as `@file` arguments.
- Keep `--tools read,grep,find,ls` (read-only). Add `bash` only if the task needs to run commands, and say so in `state.md`.
- Use the same `--session-id` again for a follow-up question, so the subagent remembers the first run.
- Record each printed block ID in `state.md`.

## 4. Wait, verify, merge

- Run `rex wait --for 15m <blockId>` for each block. Do not poll the output. A non-zero exit means that subagent failed: leave its pane open and tell the user.
- While they run, do your own part of the work.
- Read `$d/<who>.md`. Check the top findings in the code yourself before you report them. Mark anything you could not confirm.
- Merge the replies: deduplicate, note who found what, sort by severity.
- Close each successful pane with its own `rex block close <id>` call, so one stale ID does not stop the rest. Leave failed panes open.

## Cost

Measured on one repo-wide code review: Opus $1.27 / 3.5 min, Fable $2.40 / 4 min, Haiku 5.5 $0.11 / 2.5 min. Haiku found about half of the shared findings and missed both top security issues. Use Haiku as a cheap extra reviewer or for broad sweeps, not as the only reviewer.

## Report

Give the merged findings (top first, with `file:line`), where the models disagreed and what you think, what they agreed is good, and the path to `/tmp/rex-subs/<name>/`.
