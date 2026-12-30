---
name: understand
description: Manual-only workflow for learning the user's preferences, project goals and recurring corrections into a personal <handle>-mode skill and project checks. Run only when the user explicitly invokes understand.
disable-model-invocation: true
---

# Understand

If missing from context, read [UEV defaults](references/defaults.md) once.

Run only when the user explicitly invokes this skill. Never run it automatically at the end of routine tasks.

## Entry dispatch

- **With a specific instruction** (e.g. mine history, fill gaps, reflect, incremental archaeology, audit/prune, or natural phrasing): run only that narrowest step without showing the menu.
- **With no specific instruction** (just `/uev:understand` in Claude Code, `/understand` in DeepSeek Harness, or `understand`): first inspect the current state read-only—whether a personal `<handle>-mode/SKILL.md` or project rules (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`) exist, whether new commits or conversations occurred since the last update, whether the current session had corrections, and whether existing rules look bloated or stale. Then present a short menu of the five steps below, mark **one recommended option** with a one-sentence reason based on what you found, and wait for the user's choice:
  1. **Mine history**: first-time extraction of recurring patterns from authorized project transcripts.
  2. **Fill gaps**: 1–2 short rounds of multiple-choice questions plus one open-ended prompt for intent not covered by history.
  3. **Reflect session**: scan only the current conversation and route fresh corrections to the highest level that enforces them.
  4. **Incremental archaeology**: mine only history added since the last update to `<handle>-mode` or project rules.
  5. **Audit & prune**: resolve contradictions, delete stale or already-enforced text, and verify proposed principles on past cases.

Keep a discussion in chat unless the user asks to edit files. The main agent resolves tradeoffs with the user.

## 0. Check existing rules and personal mode

Look for existing project rules (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, or local rules) and any existing personal `<handle>-mode/SKILL.md`—check the host's user-level global skills directory first (e.g. `~/.claude/skills/*-mode/SKILL.md` in Claude Code, `~/.dsh/skills/*-mode/SKILL.md` in DeepSeek Harness, `~/.gemini/config/skills/*-mode/SKILL.md` in Antigravity), then project skills.

- When a file already exists, default to an **in-place incremental update**: preserve sections the user has not contradicted, and mine only history since it was last changed (`git log -1 --format=%cI <path>`).
- When creating `<handle>-mode/SKILL.md` for the first time, **always ask the user what name/handle (`<handle>`) to use before saving**. Default the target path to the host's **user-level global skills directory** (e.g. `~/.claude/skills/<handle>-mode/SKILL.md` in Claude Code, `~/.dsh/skills/<handle>-mode/SKILL.md` in DeepSeek Harness, `~/.gemini/config/skills/<handle>-mode/SKILL.md` in Antigravity) so `/<handle>-mode` works in any project; use a project-local path only if the user explicitly asks for it.
- Default to `disable-model-invocation: true` unless the user explicitly wants it active on every turn.
- In DeepSeek Harness, skill names must be lowercase ASCII kebab-case (words of `a-z0-9` separated by `-`): confirm a conforming handle before writing, and check that the new skill appears in the catalog before claiming `/<handle>-mode` works.
- Get explicit authorization for the path and draft before creating or editing personal or global files.

## 1. Mine history / Incremental archaeology

Use only conversation history, commits, reverts, reviews and decisions the user allows **within the current project**. Never read unrelated projects or private chats across workspaces.

Split the target window (e.g. 2–4 weeks for first-time mining, or only since the last update for incremental archaeology) into separate time slices and cross-check findings. If delegation is allowed and helpful, run read-only subagents in parallel across slices; if the user assigned the work to the main agent alone, do it serially without subagents.

Look for recurring signals:
- Response preferences (length, tone, format, "plain words" corrections)
- Autonomy and delegation boundaries (when to proceed, ask, or use subagents)
- Verification posture (what counts as done, tests vs live checks, review depth)
- Code and prose discipline (reuse, style, lint/format tools, repeated complaints)
- Process conventions (commits, branches, cleanup, checks)
- Meta preferences (fixing rules mid-task, removing noisy instructions)

Require a pattern to appear across **2+ slices** (or repeated instances) before elevating it. Drop lone signals, one-off compromises, and contradicted preferences as noise.

## 2. Fill gaps

History misses intent that has not surfaced yet. Do not ask 20 open-ended questions. Use **1–2 short rounds of multiple-choice questions** (4–6 options each), starting broad and following up only on selected areas, then one open-ended question to catch anything missed.

For project goals, describe what someone should be able to do, under what conditions, and how to tell it worked. Separate hard limits from preferences, and leave unknown thresholds open.

## 3. Reflect session & route by highest leverage

Route each durable finding to the right destination, preferring code over prose:
1. **Architecture**: eliminate the invalid choice, unify duplicate sources of truth, or remove dead patterns an agent would copy.
2. **Types, lint or automated checks**: enforce project errors in code and prove the new check fails on a real past mistake.
3. **Project rules (`CLAUDE.md` / `AGENTS.md` / `GEMINI.md`)**: keep only project goals, non-goals, boundaries, and judgment calls that cannot be checked automatically. State each tradeoff default, its cost, and exceptions.
4. **Personal `<handle>-mode/SKILL.md`**: store durable cross-project working style (response style, autonomy, delegation, verification posture, prose/code discipline, process habits). Keep tentative preferences provisional and require explicit authorization before writing globally.

During project setup, inspect how the project builds, runs and tests real behavior. If reliable checks are missing and authorized, follow `verify` to build and run the smallest useful check.

## 4. Audit & prune, review and land

- Test a proposed principle on a real past case with the original decision hidden. Compare the prediction with the constraints and outcome; new evidence can justify a different answer.
- Keep only specific, operational rules (e.g. "tables for comparisons", not "communicate clearly").
- Reference other skills or docs by path instead of pasting excerpts.
- Delete contradictory, stale, or already-enforced reminders so rules stay short.
- Do not copy another person's rules verbatim—the user's `<handle>-mode` is their own.

Show the proposed draft or diff for the user to vibe-check (does it sound like them, what is missing, what to cut) before landing changes.
