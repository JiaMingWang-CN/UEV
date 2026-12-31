---
name: verify
description: Use before handing over software changes, when asked to verify or review independently, or when building repeatable project checks. Leave the implementation untouched during review-only tasks.
---

# Verify

If missing from context, read [UEV defaults](../understand/references/defaults.md) once.

Recover the acceptance criteria from the original request and prior agreements. Identify one way the change could appear to work while failing the user. Check the actual result yourself.

When working alone, identify the review as your own. A delegated reviewer reports findings without editing.

## Check the current version

1. Review the full diff and affected boundaries before finishing—check for duplicate controls or states, missed existing styles/conventions, accidental mutable returns, and removed or skipped tests, weaker assertions, changed baselines or edited check scripts. Explain material changes even when justified.
2. Confirm the expected tests ran. Exercise the real entry point. Check the complete result, including missing, duplicate or unintended effects. Use a failing example to prove the check notices a regression. Compare performance under matching conditions and refactors against prior behavior.
3. For high-risk changes where delegation is allowed, use a fresh reviewer who did not implement the change. Share the original request, diff and reproducible evidence. Withhold the implementer's verdict to avoid bias. The main agent checks findings before acting. Keep routine checks local.
4. Separate passed, failed and unverified outcomes. For review only, report reproducible issues by impact. Otherwise return failures for repair and verify again on the new version.

## Build a missing check

When authorized, cover the highest-risk path with existing tools. Define startup, isolated data, actions, observable results and cleanup. Fail clearly on missing prerequisites. Prove the check fails on a known bad fixture and passes on a good one. Protect the user's workspace.

## Record evidence

With Git and Node.js 18+, run the [checker](scripts/check.cjs) from the project root. Replace CHECK with its absolute path. Use trusted commands without secrets.

In DeepSeek Harness, prefer the `uev_check` tool (`run`, `bind`, `status`, `unbind`) when it is available; fall back to the checker CLI only when the tool is unavailable. In Grok Build and Codex, run the checker CLI; those hosts have no UEV checker tool.

- Prefer `node "CHECK" run` for registered projects. Keep every required case. Only register or change automation with explicit permission.
- Otherwise use a real runner with flat TAP output, e.g. `node "CHECK" run -- node --test --test-reporter=tap` or Vitest with `--reporter=tap-flat`. Run the whole relevant suite and verify builds separately.
- When no supported report exists, use native checks, report their limits and leave automatic verification pending. Never manufacture evidence. Recheck after edits.

When a check fails or cannot start, report the concrete cause and remaining scope. Retry after changing the code or fixing the environment. A failed attempt never counts as passing evidence.

Distinguish the tested scope from the user's whole goal. Flag unresolved risks and keep the verdict open while review is pending.
