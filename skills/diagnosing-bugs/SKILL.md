---
name: diagnosing-bugs
description: Find the cause of a bug before fixing it. Use when something is broken, failing, flaky or slow, when the user says "it doesn't work", "still an error", "fix it" or "debug this", or asks why a system did something wrong.
metadata:
  author: Matt Pocock (shortened)
  source: https://github.com/mattpocock/skills/tree/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/diagnosing-bugs
---

# Diagnosing bugs

Get a check that goes **red** on this bug before you form a theory. If the cause is obvious from the error, fix it and go to step 5.

Replace secrets with `<REDACTED>` in everything you show.

## 1. Build a red check

Write one command that shows the user's exact symptom, and run it. Try, in this order:

1. a failing test
2. a curl or CLI call with a fixture
3. a browser script or DevTools check of the page
4. a replay of a real request, event or log
5. a small harness around the failing code
6. `git bisect`, or a diff between a good and a bad version or config
7. a human clicking through `scripts/hitl-loop.template.sh`

Make it fast, and give the same result every run. For a flaky bug, loop it until it fails often enough to compare runs.

**Production incident you cannot reproduce:** use the evidence instead. Build a timeline from logs, database rows and deploys, and name the first event that went wrong.

If you have neither a check nor evidence, stop. Say what you tried and ask for access, a captured artifact, or permission to add logging.

## 2. Shrink it

Confirm it is the user's bug and not a nearby one. Remove inputs, config and steps one at a time while the check stays red.

## 3. Rank the causes

List 3-5 possible causes, most likely first. Give each a prediction: "If X is the cause, changing Y makes it pass." Show the user the list and continue without waiting.

## 4. Test one cause at a time

Change one thing per run. Prefer a debugger or REPL, then a few targeted logs tagged `[DEBUG-xxxx]`. For slowness, measure a baseline first, then bisect.

## 5. Fix and prove it

1. Turn the red check into a regression test where the real bug pattern can be reached. If there is no such place, say so.
2. Watch it fail, make the smallest fix for the cause, and watch it pass.
3. Run the original, unshrunk scenario again.
4. Remove the debug logs and throwaway files.

## Report

Give the cause in one sentence, the evidence for it, the fix, and what you could not verify.
