---
name: understand
description: Use when taking over a project, clarifying what success means, or turning repeated corrections into decisions and checks. Skip the interview for routine edits.
---

# Understand

If missing from context, read [UEV defaults](references/defaults.md) once.

Read the request, project guidance and relevant code first. Reuse reliable answers. Keep a discussion in chat unless the user asks for changes.

The main agent resolves tradeoffs with the user. Treat one-task choices as local to that task.

## Find the choices that matter

- Separate personal preferences, project constraints and the current task. For each tradeoff, name the default, its cost and when to make an exception. Distinguish hard limits from preferences.
- Describe what someone should be able to do, under what conditions, and how to tell it worked. Identify priorities, behavior to preserve and relevant exclusions. Leave unknown targets open.
- Use only authorized evidence from this project. Look for decisions, reversals and failures. A single compromise is weak evidence of a lasting preference.
- Resolve technical questions by checking facts. For a consequential choice only the user can settle, ask about one conflict at a time. Recommend an option and explain its cost. Continue independent, reversible work.

## Improve future decisions

When asked to initialize or update guidance, edit the existing project rules narrowly. Keep tentative preferences provisional. Get explicit authorization before changing global settings.

Test a proposed principle on a real case with the original decision hidden. Compare the prediction with the constraints and outcome. New evidence can justify a different answer.

For repeated errors, first try eliminating the invalid choice by design. Then consider types, static checks or regression tests. Prove the check catches a past failure. Remove redundant reminders.

During setup, inspect how the project builds, runs and tests real behavior. If needed and authorized, follow verify to build and run the smallest useful check. Record only decisions, goals, evidence and open questions that affect future work.
