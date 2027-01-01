---
name: acceptance
description: Manual only. Build or maintain the project's own control tool and feature map, so agents can drive the real app and prove behavior.
disable-model-invocation: true
---

# Acceptance

Run only when the user invokes this skill. If missing from context, read [UEV defaults](../understand/references/defaults.md) once.

The result lives in the project: `.uev/control.mjs` (runner, do not edit), `.uev/journeys.mjs` (how to start and drive this app) and `.uev/features/` (what users can do). Verify uses them afterwards without this skill. Run `node .uev/control.mjs --help` for commands.

## When to ask

Ask before saving the first map, before changing an expected result, and before real charges, messages or other irreversible effects. Otherwise proceed and report. Leave product code alone unless the user asks for repairs.

## Build it

1. Learn from the repository what users touch, how the app starts, which drivers and fixtures exist, and whether it can run on isolated data. Ask only what the code cannot answer.
2. Draft the three to five core features in the shape of [the example](references/feature-example.md), one file each. Take expected results from requirements and agreements. Where the code disagrees, show the conflict. Include every user entry point and the rejection or cancel path that matters. Show the user the list of IDs with expected results and wait for approval.
3. From the project root run `node "<skill-dir>/scripts/control.mjs" init`, then fill in `journeys.mjs`. Reuse the project's own browser driver when it has one. Mark an entry `manual` when only a host browser or human judgment can check it. Never replace a user path with an internal call.
4. Await every `ctx.exec`. It requires exit 0 unless the case explicitly sets `expectedCode` for a documented rejection. Use `ctx.waitFor` for retryable readiness probes. A failed probe can recover on the next attempt. Outside probes a caught command failure still fails its step. Keep every captured file intact until the run closes. Run `list`, `doctor` and the journeys. Break the app or fixture once to see a journey fail, then restore it. Drive one manual entry if any exist. Inspect the saved evidence yourself. An unexecuted tool is a draft.

## Maintain it

Before running checks, compare the project runner with the installed skill's `scripts/control.mjs`. For a missing or outdated generated copy, run `node "<skill-dir>/scripts/control.mjs" init` from the project root. This refreshes only the runner and preserves existing journeys and feature files. Preserve unexpected local edits for review. Check `list` and `doctor` after upgrading.

Compare the map with current routes, commands, menus and recent changes in both directions. Run every journey and drive the affected manual entries. Then sort each mismatch:

- The description or driver is outdated: fix it and run it again.
- The app is broken or a feature vanished: report it. Never edit the map to hide it.

## Drive manual entries

Run `up` in the background and use the host's browser on the address it prints. Check that the page belongs to this run. Follow the recipe, view the screenshot, then `record` the verdict and `down` the app. Use `blocked` only when something outside the app prevented the check.

## Make it enforceable

Offer to register a few fast journeys with the Verify checker, which reruns them at the end of a turn and allows about 80 seconds. A project has one registered command, so combine them with existing tests in a project script that prints flat TAP. Register only with explicit permission.

Report each ID as passed, failed or not run, with evidence paths and anything left behind.
