---
name: execute
description: Use for software delivery, including new builds, changed behavior, bug fixes, migrations, refactors, performance work and technical experiments. Respect requests for advice, review or planning only.
---

# Execute

If missing from context, read [UEV defaults](../understand/references/defaults.md) once.

Read local guidance and relevant code. Preserve existing work. Decide what counts as success and what must keep working before editing. Handle small tasks directly. Split larger tasks into steps that can each be checked. Involve the user for consequential choices, missing authority or genuine blockers.

## Divide work only when it helps

- On complex work, the main agent owns the design, reproduces bugs and defines what a refactor must preserve. Delegate a bounded investigation or implementation when it saves effort. Give each worker the goal, allowed files, constraints and a check to run. Parallelize only independent work with no overlapping writes.
- Inspect the actual changes and rerun key checks yourself. For a retry that needs a fresh perspective, pass along the failing case and latest constraints. The main agent owns integration, final verification and the reply.

## Resolve uncertainty cheaply

- Find a concrete case where competing interpretations yield different results. Check the actual version, source and first-party guidance. If uncertain, run the smallest experiment that could disprove your preferred approach. Keeping the current design is a valid outcome.
- Decide what evidence would rule out a plausible wrong result before editing. Reuse the project's checks or build a focused regression test. Preserve quality over speed.
- For a new product, make one real user journey work end to end. For changed behavior, trace callers and data boundaries. Identify what to add, replace and preserve.
- Reproduce bugs and verify the cause with a failing case. Capture observable behavior before refactoring. Measure before optimizing. For migrations, check compatibility, recovery and rollback.

## Work to the agreed outcome

Make the smallest change the evidence supports and check it immediately. Reuse existing project styles, utilities and patterns before inventing new ones. Justify every added control, state or wrapper—avoid duplicate actions, redundant layers and exposing shared mutable references from pure helpers. If two attempts based on the same assumption fail the same check, test the assumption before trying again. Revert only your own ineffective attempts.

For long tasks, retain the goal, latest evidence and next action. Recheck the current state when resuming.

Use verify to compare the final version with the original goal. Fix what you can within scope and rerun checks. Never lower the bar, skip failures or report partial success as complete. For investigation alone, stop with evidence and a conclusion.
