# uev

three small skills and a thin set of git-backed hooks for ai coding agents: **understand**, **execute**, and **verify**.

there's a growing habit of fixing every agent mistake by piling more prose into prompts and skills. that bloats context, slows down every turn, and still leaves the agent free to skip tests or declare "exit code 0" good enough.

**uev takes the opposite bet.** keep the instructions short, write them in english, reply to the user in plain simplified chinese by default, and move enforcement out of text into code. it's inspired by [`pstack`](https://github.com/cursor/plugins/tree/main/pstack)'s core idea—understand intent, encode lessons in structure, and prove the work—stripped down to one small plugin with zero npm dependencies.

requires node.js 18+ and git. works locally with no extra model service.

## install

in claude code:

```bash
/plugin marketplace add JiaMingWang-CN/UEV
/plugin install uev@uev
```

or in one step:

```bash
/plugin install uev --marketplace JiaMingWang-CN/UEV
```

claude code leaves auto-update off for third-party marketplaces. to update by hand, run `claude plugin update uev@uev`. to load locally for one session:

```bash
claude --plugin-dir "C:\Programs\UEV"
# or pass the packaged archive:
claude --plugin-dir "/path/to/uev-claude-0.2.5.zip"
```

run `/hooks` to confirm all four hooks loaded.

for cursor or other hosts supporting the [agent plugins 1.0](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json) spec, the root [`plugin.json`](./plugin.json) stays in sync with [`.claude-plugin/plugin.json`](./.claude-plugin/plugin.json).

for any other host that reads markdown skills, copy `skills/` or run the installer:

```bash
node install.cjs "/path/to/project/.agents/skills"
```

see [docs/PORTABLE.md](./docs/PORTABLE.md) for portable setup details.

## get started

1. install or load uev.
2. optionally bind a trusted project's test command once so `Stop` can auto-verify every change against a locked case list (see [hooks and verification](#hooks-and-verification)).
3. describe the outcome you want. you don't need to memorize skill names for daily work. when you want to capture your own working style across projects, run `/uev:understand` manually.

## skills

all three skill bodies are written in english and share one defaults file: [`skills/understand/references/defaults.md`](./skills/understand/references/defaults.md). by default, agents reply in simplified chinese, lead with the result, aim for 200 chinese characters and at most three key points, and explain unfamiliar terms in plain words.

| skill | trigger | use it when |
|---|---|---|
| [`/uev:understand`](./skills/understand/SKILL.md) | manual only (`disable-model-invocation: true`) | mining authorized project history, filling gaps with brief multiple-choice questions, reflecting on corrections, incremental archaeology, or pruning stale rules into a personal `<handle>-mode` skill and project checks. |
| [`/uev:execute`](./skills/execute/SKILL.md) | auto or `/uev:execute` | delivering software changes—new builds, behavior edits, bug fixes, migrations, refactors, perf work, or small experiments. reuses existing project patterns first and avoids duplicate controls or mutable leaks. |
| [`/uev:verify`](./skills/verify/SKILL.md) | auto or `/uev:verify` | reviewing the full diff before handoff, checking real behavior from the true entry point, spotting removed/skipped/weakened tests, or building a missing repeatable check. |

### delegation

simple tasks stay with the main agent. on complex work, the main agent owns the design, reproduces bugs, and may delegate bounded investigation, implementation, or independent review. if you say "do this in the main agent only" (for example, `这次由主 Agent 完成`), delegation is disabled for that entire scope—including retries and review.

### examples

```text
/uev:understand
```
inspects current state read-only and shows a 5-step menu—mine history, fill gaps, reflect session, incremental archaeology, audit & prune—highlighting one recommendation with a short reason.

```text
/uev:understand reflect
/uev:understand audit and prune stale rules
/uev:execute fix the export losing its last row and preserve sorting
/uev:verify check the latest diff without editing code
```

## hooks and verification

claude code runs four hooks from [`hooks/hooks.json`](./hooks/hooks.json) backed by [`hooks/gate.cjs`](./hooks/gate.cjs) and [`skills/verify/scripts/check.cjs`](./skills/verify/scripts/check.cjs):

| hook | role |
|---|---|
| `SessionStart` | loads shared defaults once per context (startup, resume, compact). |
| `UserPromptSubmit` | snapshots the git worktree baseline and passes only the checker path to git projects. |
| `PreToolUse` | blocks direct destructive git invocations (`push --force`, `reset --hard`, `clean -f`) while allowing simple dry runs. fails closed (`onFailure: "block"`). |
| `Stop` | compares the worktree before and after the turn. blocks premature completion without valid evidence, auto-reruns registered checks, flags deleted/skipped/weakened tests for human review, and stops with a warning after repeated failures instead of claiming success. |

### flat TAP evidence, not exit code 0

`check.cjs` rejects empty no-ops, git queries, inline node evals, syntax-only checks, and shell wrappers (`cmd.exe`, `bash`, `sh`, `pwsh`). it requires a complete, flat **TAP 13/14** report from the current execution (for example, `node --test --test-reporter=tap` or vitest `--reporter=tap-flat`).

when you bind a command in a trusted repository, uev locks both the command and the exact set of passing test cases—missing, skipped, or substituted cases fail verification. editing or unbinding the baseline mid-turn marks the result as pending review.

```bash
node "CHECK" run -- node --test --test-reporter=tap
node "CHECK" bind -- node --test --test-reporter=tap
node "CHECK" run
node "CHECK" status
node "CHECK" unbind
```

replace `CHECK` with the absolute path to `skills/verify/scripts/check.cjs`. bind only commands you trust; bound commands run automatically under your user account. on windows, common `npm`, `pnpm`, and `yarn` test/run scripts fall back safely when direct launch fails.

### state and limits

- state lives outside the repository in `~/.uev/` (override with an absolute `UEV_HOME`). command output is not stored, and free-form arguments are masked in summaries.
- quick turn-start scans use metadata for untracked files larger than 10 MiB; formal checks, `status`, and before/after proofs always hash file contents.
- markdown-only edits skip un-bound checks unless test/verification files are touched.
- local hooks catch laziness, not determined bypasses or semantic bugs. protect critical releases with independent ci.

## make it yours

run `/uev:understand` when you want uev to learn how you actually work—never on every routine task.

- it checks existing project rules (`CLAUDE.md`, `AGENTS.md`) and any existing `*-mode/SKILL.md` first.
- on first creation, it **always asks for your handle/name** and defaults to your user-level global skills directory (e.g. `~/.claude/skills/<handle>-mode/SKILL.md`), so `/<handle>-mode <task>` works in any project.
- on repeat runs, it mines only history added since the last update, cross-checks patterns across 2+ time slices, fills gaps with 1–2 short multiple-choice rounds, and asks you to vibe-check the draft before writing.
- project-specific mistakes are routed by leverage: architecture first, then types/lint/tests, then project rules, and personal preferences last.

## self-check

run the isolated regression suite (34 tests in temporary git repos, zero dependencies):

```bash
node tests/check.cjs
```

rebuild both distribution archives into `dist/`:

```bash
python scripts/package.py
```

## license

[MIT + No Capture License (MITNC-1.1)](./LICENSE) (`LicenseRef-MITNC-1.1`, source-available license, not OSI open source).
