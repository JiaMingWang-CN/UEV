---
name: simplify
description: Manual only. Remove dead code, duplication and unnecessary complexity while preserving behavior.
disable-model-invocation: true
---

# Simplify

Run only when the user explicitly invokes this skill. If missing from context, read [UEV defaults](../understand/references/defaults.md) once.

1. Inspect the requested scope, or the project by default. Respect review-only requests. Use existing tools to find unused code and dependencies, duplicate logic, obsolete compatibility paths, redundant checks, wrappers and comments.
2. Trace each candidate to its callers and entry points. Check exports, dynamic loading, configuration, build and runtime use. A missing static reference alone proves nothing. Keep uncertain cases and explain the missing evidence.
3. Before editing, capture current behavior with a focused test, snapshot or real run. Preserve public contracts, side effects and error handling. Skip changes you cannot verify.
4. Follow Execute in small batches. Delete first. Merge duplicates only when they express the same rule and the result is easier to follow. Preserve useful boundaries and comments explaining why. Leave unrelated fixes separate.
5. Replay the baseline after each batch. Undo only your own changes if behavior drifts or the result is harder to read. Use Verify before handover.

Report what became simpler, how equivalence was checked and what you kept due to uncertainty. No change is a valid result. Never optimize for lines deleted.
