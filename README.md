# uev

three small skills and a thin set of git-backed hooks for ai coding agents: **understand**, **execute**, and **verify**. ships native adapters for claude code, antigravity (agy), and deepseek harness (dsh), plus portable skills for any markdown host.

**why:** fixing every agent mistake with more prose bloats context and still leaves the agent free to skip tests or treat "exit code 0" as proof. uev keeps instructions short (written in english, replying in plain simplified chinese by default) and moves enforcement into code. inspired by [`pstack`](https://github.com/cursor/plugins/tree/main/pstack), stripped down to zero npm dependencies.

requires node.js 18+ and git. runs locally with no extra model service.

## install

### claude code

```bash
/plugin marketplace add JiaMingWang-CN/UEV
/plugin install uev@uev
# or in one step:
/plugin install uev --marketplace JiaMingWang-CN/UEV
```

third-party marketplaces don't auto-update; run `claude plugin update uev@uev` to update. to load locally for one session:

```bash
claude --plugin-dir "/path/to/UEV"
# or pass uev-claude-1.0.0.zip
```

run `/hooks` to confirm all four hooks loaded.

### antigravity (agy)

install as a native plugin (uses root [`hooks.json`](./hooks.json)):

```bash
node install.cjs --agy
node install.cjs --agy --force                              # update
node install.cjs --agy "/path/to/project/.agents/plugins/uev" # workspace scope
```

or extract `uev-antigravity-1.0.0.zip` into `~/.gemini/config/plugins/uev`.

### deepseek harness (dsh)

requires `^0.4.1-alpha.1` (`engines.dsh`). open **Plugins** -> **Add plugin** and pick this repo directory (or the directory extracted from `uev-dsh-1.0.0.zip`); from an agent with the plugin manager tool, call `plugin_manager` with `action: "install_bundle"` and this directory as `target`. a local install links the profile to this directory, so moving or deleting it breaks the plugin.

installs as `uev-dsh`. start a new session: all three skills work as `/understand`, `/execute`, `/verify`, while the model-facing skill catalog lists only `execute` and `verify` (`understand` is manual-only); the host also gains the `uev_check` tool, the git guard, and turn-end verification. see [docs/DSH.md](./docs/DSH.md) for lifecycle, `uev_check`, config keys, and limits.

### cursor & other hosts

root [`plugin.json`](./plugin.json) follows [agent plugins 1.0](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json) and stays in sync with [`.claude-plugin/plugin.json`](./.claude-plugin/plugin.json). for any other markdown host:

```bash
node install.cjs "/path/to/project/.agents/skills"
```

see [docs/PORTABLE.md](./docs/PORTABLE.md) for portable setup details.

## skills

all three skill bodies share [`skills/understand/references/defaults.md`](./skills/understand/references/defaults.md). by default, agents reply in simplified chinese, lead with the result, aim for 200 chinese characters and at most three key points, and explain unfamiliar terms in plain words.

| skill | trigger | use it when |
|---|---|---|
| [`understand`](./skills/understand/SKILL.md) | manual only (`disable-model-invocation: true`) | mining authorized project history, filling gaps with brief multiple-choice questions, reflecting on corrections, incremental archaeology, or pruning stale rules into `<handle>-mode` and project checks. |
| [`execute`](./skills/execute/SKILL.md) | auto or command | delivering changes (new builds, edits, bug fixes, migrations, refactors, perf work, experiments). reuses existing project patterns first and avoids duplicate controls or mutable leaks. |
| [`verify`](./skills/verify/SKILL.md) | auto or command | reviewing the full diff before handoff, verifying real behavior from the true entry point, flagging removed/skipped/weakened tests, or building a missing repeatable check. |

claude code prefixes commands as `/uev:understand`, `/uev:execute`, `/uev:verify`; dsh uses bare names (`/understand`, `/execute`, `/verify`). simple tasks stay with the main agent; complex work may delegate bounded slices. if you ask to keep work in the main agent only, delegation is disabled for that entire scope (including retries and review).

## hooks and verification

all three native adapters share [`hooks/core.cjs`](./hooks/core.cjs), [`hooks/policy.cjs`](./hooks/policy.cjs), and [`skills/verify/scripts/check.cjs`](./skills/verify/scripts/check.cjs). [`hooks/gate.cjs`](./hooks/gate.cjs) translates claude code and antigravity hook protocols; [`dsh/index.js`](./dsh/index.js) registers the same logic in dsh.

| claude code | antigravity | deepseek harness | role |
|---|---|---|---|
| `SessionStart` | `SessionStart` | system prompt section `uev:defaults` | loads shared defaults once per context (skips agy/dsh subagents). |
| `UserPromptSubmit` | `PreInvocation` (`invocationNum === 0`) | `agent/pre-step` (step 1) | snapshots git baseline and passes checker path (agy preserves baseline across `Stop -> continue`; dsh tracks every repo visited in the turn). |
| `PreToolUse` (`Bash\|PowerShell`) | `PreToolUse` (`run_command`) | `tools.guard` (`bash`, `pwsh`, `terminal_send`) | blocks direct destructive git calls (`push --force`, `reset --hard`, `clean -f`); allows simple dry runs. fails closed (including subagents). |
| `Stop` | `Stop` (`decision: "continue"`) | `agent/turn-stopping` + `agent.steer` | blocks premature completion without valid evidence, auto-reruns bound checks, flags test removals/skips/weakened assertions, skips subagents, and stops with a warning after repeated failures. |

### flat TAP evidence, not exit code 0

`check.cjs` rejects empty no-ops, git queries, inline node evals, syntax-only checks, and shell wrappers (`cmd.exe`, `bash`, `sh`, `pwsh`). it requires a complete, flat **TAP 13/14** report from the current execution (e.g. `node --test --test-reporter=tap` or vitest `--reporter=tap-flat`). binding a trusted command locks both the command and its exact passing case list—missing, skipped, or substituted cases fail.

```bash
node "CHECK" run -- node --test --test-reporter=tap
node "CHECK" bind -- node --test --test-reporter=tap
node "CHECK" run
node "CHECK" status
node "CHECK" unbind
```

replace `CHECK` with the absolute path to `skills/verify/scripts/check.cjs`. bind only commands you trust; bound commands run automatically under your user account. on windows, common `npm`, `pnpm`, and `yarn` test/run scripts fall back safely when direct launch fails.

### state and limits

- state lives outside the repo in `~/.uev/` (override with an absolute `UEV_HOME`). command output is not stored; free-form arguments are masked in summaries.
- turn-start scans use metadata for untracked files over 10 MiB; formal checks, `status`, and before/after proofs always hash file contents.
- markdown-only edits skip unbound checks unless test/verification files are touched.
- in dsh, successful verification and missing-baseline notices go to the Host log only; the model is steered only on failure or pending review.
- local hooks catch laziness, not determined bypasses or semantic bugs. protect critical releases with independent ci.

## make it yours

run `/uev:understand` (or `/understand` in dsh) manually—never on every routine task.

- with no extra instruction, it checks existing state read-only and shows a 5-step menu (mine history, fill gaps, reflect session, incremental archaeology, audit & prune) with one recommendation.
- on first creation, it **always asks for your handle/name** and defaults to your user-level global skills dir (`~/.claude/skills/`, `~/.dsh/skills/`, or `~/.gemini/config/skills/`), so `/<handle>-mode <task>` works in any project.
- repeat runs mine only history since the last update, require patterns across 2+ time slices, fill gaps with 1–2 short multiple-choice rounds, and show a draft before writing.
- project-specific mistakes route by leverage: architecture first, then types/lint/tests, then project rules (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`), and personal preferences last.

## self-check

```bash
node tests/check.cjs     # 41 tests in this repo (includes the 11-test dsh suite when tests/dsh.mjs is present)
node tests/dsh.mjs       # dsh bundle suite only (ships in the uev-dsh archive)
python scripts/package.py # rebuilds all four archives into dist/
```

## license

[MIT + No Capture License (MITNC-1.1)](./LICENSE) (`LicenseRef-MITNC-1.1`, source-available license, not OSI open source).
