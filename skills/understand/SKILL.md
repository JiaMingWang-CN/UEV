---
name: understand
description: Manual-only workflow for learning the user's preferences, project goals and recurring corrections from authorized project history, brief questions and session reflection. Run only when the user explicitly invokes understand.
disable-model-invocation: true
---

# Understand

If missing from context, read [UEV defaults](references/defaults.md) once.

Run only when the user explicitly invokes this skill. Never run it automatically at the end of routine tasks. Pick the narrowest mode that matches the request:
- **Initialize / refresh**: mine authorized project history, ask brief multiple-choice questions, and draft or update project guidance.
- **Reflect**: review the current conversation after a mistake or correction and route durable learnings to the highest level that enforces them.
- **Audit / prune**: resolve contradictions, delete stale or already-enforced text, and test proposed principles against real past decisions.

Keep a discussion in chat unless the user asks to edit files. The main agent resolves tradeoffs with the user.

## 0. Check existing rules

Inspect existing project guidance (`CLAUDE.md`, `AGENTS.md`, or local rules) and any personal skill the user points to. When rules already exist, default to an **in-place incremental update**:
- Preserve sections the user has not contradicted.
- Mine only history since the file was last changed (e.g. `git log -1 --format=%cI <path>`).
- Keep tentative preferences provisional. Get explicit authorization before editing personal or global settings.

## 1. Mine authorized project history

Use only conversation history, commits, reverts, reviews and decisions the user allows **within the current project**. Never read unrelated projects or private chats across workspaces.

When enough history exists (e.g. 2–4 weeks), split it into separate time slices and cross-check findings. If delegation is allowed and helpful, run read-only subagents in parallel across slices; if the user assigned the work to the main agent alone, do it serially without subagents.

Look for recurring signals:
- Response preferences (length, tone, format, "plain words" corrections)
- Autonomy and delegation boundaries (when to proceed, ask, or use subagents)
- Verification posture (what counts as done, tests vs live checks, review depth)
- Code and prose discipline (reuse, style, lint/format tools, repeated complaints)
- Process conventions (commits, branches, cleanup, checks)
- Meta preferences (fixing rules mid-task, removing noisy instructions)

Require a pattern to appear across **2+ slices** (or repeated instances) before elevating it. Drop lone signals, one-off compromises, and contradicted preferences as noise.

## 2. Ask briefly with choices

History misses intent that has not surfaced yet. Do not ask 20 open-ended questions. Use **1–2 short rounds of multiple-choice questions** (4–6 options each), starting broad and following up only on what matters, then one open-ended question to catch anything missed.

For project goals, describe what someone should be able to do, under what conditions, and how to tell it worked. Separate hard limits from preferences, and leave unknown thresholds open.

## 3. Route learnings by highest leverage

Before adding prose, route each durable finding to the highest level that prevents the error:
1. **Architecture**: eliminate the invalid choice, unify duplicate sources of truth, or remove dead patterns an agent would copy.
2. **Types, lint or automated checks**: enforce the rule in code and prove the new check fails on a real past mistake.
3. **Project rules**: write only judgment calls that cannot be checked automatically. State the tradeoff default, its cost, and when to make an exception.
4. **Personal / global preferences**: update only with explicit authorization.

During project setup, inspect how the project builds, runs and tests real behavior. If reliable checks are missing and authorized, follow `verify` to build and run the smallest useful check.

## 4. Prune, review and land

- Test a proposed principle on a real past case with the original decision hidden. Compare the prediction with the constraints and outcome; new evidence can justify a different answer.
- Keep only specific, operational rules (e.g. "tables for comparisons", not "communicate clearly").
- Reference other skills or docs by path instead of pasting excerpts.
- Delete contradictory, stale, or already-enforced reminders so rules stay short.
- Do not copy another person's rules verbatim—the user's working style is their own.

Show the proposed draft or diff for the user to vibe-check (does it sound like them, what is missing, what to cut) before landing changes.
