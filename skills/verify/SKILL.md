---
name: verify
description: Use before handing over software changes, when asked to verify or review independently, or when building repeatable project checks. Leave the implementation untouched during review-only tasks.
---

# Verify

If missing from context, read [UEV defaults](../understand/references/defaults.md) once.

Recover acceptance criteria from the request and prior agreements. Check changes against relevant project constraints and confirmed decisions. Reuse known context. If memory conflicts with the latest request or code, verify the facts and follow current intent. Try to disprove the change. For concurrency, permissions, deletion or state transitions, exercise a counterexample such as a write between approval and cleanup. Check whether tests catch it and verify the resulting state safely.

When working alone, identify the review as your own. A delegated reviewer reports findings without editing.

## Check the current version

1. When the implementation is ready, review the full diff and affected boundaries once—check for duplicate controls or states, missed existing styles/conventions, accidental mutable returns, and removed or skipped tests, weaker assertions, changed baselines or edited check scripts. Explain material changes even when justified.
2. Confirm the expected tests ran. Exercise the real entry point. Check the complete result, including missing, duplicate or unintended effects. Use a failing example to prove the check notices a regression. Compare performance under matching conditions and refactors against prior behavior.
3. For high-risk changes where delegation is allowed, use a fresh reviewer who did not implement the change. Share the original request, diff and reproducible evidence. Withhold the implementer's verdict to avoid bias. The main agent checks findings before acting. Keep routine checks local.
4. Return confirmed blockers for repair when changes are in scope. After a minor fix, verify the original failure, affected behavior and possible regressions on the new version. Repeat the full review only for new behavior, a redesign or a large new diff. Always rerun required checks.

## Decide when to stop

Block delivery for demonstrated defects in intended behavior, failed required checks or incorrect shipped documentation. A pre-existing issue blocks only if the change copies it or newly exposes it. For review only, report all reproducible findings by impact without editing.

Report FAIL for confirmed blockers and UNVERIFIED for missing evidence or pending review. List both when applicable. Once review is complete, evidence confirms the acceptance criteria, required checks pass and no blockers remain, stop with PASS or PASS WITH NOTES. Leave non-blocking improvements for follow-up.

## Drive the real app

If the project has `.uev/control.mjs`, use it instead of writing a one-off script. `node .uev/control.mjs --help` lists the commands and `.uev/features/` lists what users can do. Run the affected journeys and drive the affected manual entries. When an authorized change alters a mapped path, update its journey and entry with it. Changing an expected result needs the user's approval.

## Build a missing check

When authorized, cover the highest-risk path with existing tools. Define startup, isolated data, actions, observable results and cleanup. Fail clearly on missing prerequisites. Prove the check fails on a known bad fixture and passes on a good one. Protect the user's workspace.

## Record evidence

With Git and Node.js 18+, run the [checker](scripts/check.cjs) from the project root. Replace CHECK with its absolute path. Use trusted commands without secrets.

In DeepSeek Harness, prefer the `uev_check` tool (`run`, `bind`, `status`, `unbind`) when it is available; fall back to the checker CLI only when the tool is unavailable. In Grok Build and Codex, run the checker CLI; those hosts have no UEV checker tool.

- Prefer `node "CHECK" run` for registered projects. Keep every required case. Only register or change automation with explicit permission.
- Otherwise use a real runner with flat TAP output, e.g. `node "CHECK" run -- node --test --test-reporter=tap` or Vitest with `--reporter=tap-flat`. Run the whole relevant suite and verify builds separately.
- When no supported report exists, use native checks, report their limits and leave automatic verification pending. Never manufacture evidence. Recheck after edits.

When a check fails or cannot start, report the concrete cause and remaining scope. Retry after changing the code or fixing the environment. A failed attempt never counts as passing evidence.

Report evidence by scope: checker results (registered or temporary, with count), native checks run separately (command and outcome), and unverified behavior (reason). Omit empty categories. A temporary report covers only the cases run. Never infer complete coverage from a passing count. Flag unresolved risks and keep the verdict open while review is pending.
