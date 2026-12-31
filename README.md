# uev

three small skills and a thin set of git-backed hooks for ai coding agents: **understand**, **execute**, and **verify**. ships native adapters for claude code, antigravity (agy), deepseek harness (dsh), grok build, and codex, plus portable skills for any markdown host.

**why:** fixing every agent mistake with more prose bloats context and still leaves the agent free to skip tests or treat "exit code 0" as proof. uev keeps instructions short (written in english, replying in plain simplified chinese by default) and moves enforcement into code. inspired by [`pstack`](https://github.com/cursor/plugins/tree/main/pstack), stripped down to zero npm dependencies.

requires node.js 18+ and git for core checks. use Node.js 24+ for history features across every supported host. runs locally with no extra model service.

## install

For native installer updates, `--force` checks the target's UEV manifest and hook files before copying. Use a dedicated plugin directory. Matching package files are replaced, unrelated files and obsolete files are retained.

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
# or pass uev-claude-1.0.1.zip
```

run `/hooks` to confirm all four hooks loaded.

### antigravity (agy)

install as a native plugin (uses root [`hooks.json`](./hooks.json)):

```bash
node install.cjs --agy
node install.cjs --agy --force                              # update
node install.cjs --agy "/path/to/project/.agents/plugins/uev" # workspace scope
```

or extract `uev-antigravity-1.0.1.zip` into `~/.gemini/config/plugins/uev`.

### deepseek harness (dsh)

requires `^0.4.1-alpha.1` (`engines.dsh`). open **Plugins** -> **Add plugin** and pick this repo directory (or the directory extracted from `uev-dsh-1.0.1.zip`); from an agent with the plugin manager tool, call `plugin_manager` with `action: "install_bundle"` and this directory as `target`. a local install links the profile to this directory, so moving or deleting it breaks the plugin.

installs as `uev-dsh`. start a new session: all three skills work as `/understand`, `/execute`, `/verify`, while the model-facing skill catalog lists only `execute` and `verify` (`understand` is manual-only); the host also gains the `uev_check` tool, the git guard, and turn-end verification. see [docs/DSH.md](./docs/DSH.md) for lifecycle, `uev_check`, config keys, and limits.

### grok build

grok build has two hook surfaces. install the matching plugin, or add this repo as a marketplace:

```bash
node install.cjs --grok      # Terminal UI → ~/.grok/plugins/uev
node install.cjs --cursor    # Agents Window → ~/.cursor/plugins/uev
node install.cjs --cursor-cloud /path/to/repo   # cloud agents: repo hooks + alwaysApply rule (commit & push)
```

see [docs/GROK.md](./docs/GROK.md) and [docs/GROK.zh.md](./docs/GROK.zh.md) for events, session stores, and limits. a simplified chinese overview is in [README.zh.md](./README.zh.md).

### codex

```bash
node install.cjs --codex     # ~/.codex/plugins/uev
# or: codex plugin marketplace add JiaMingWang-CN/UEV
```

enable the plugin, then trust the hooks with `/hooks`. see [docs/CODEX.md](./docs/CODEX.md) and [docs/CODEX.zh.md](./docs/CODEX.zh.md).

### other hosts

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
| [`execute`](./skills/execute/SKILL.md) | auto or command | deliver changes, resume work or [recall](#recall) earlier decisions in a specified project. |
| [`verify`](./skills/verify/SKILL.md) | auto or command | reviewing the full diff before handoff, verifying real behavior from the true entry point, flagging removed/skipped/weakened tests, or building a missing repeatable check. |

claude code prefixes commands as `/uev:understand`, `/uev:execute`, `/uev:verify`; dsh uses bare names (`/understand`, `/execute`, `/verify`). simple tasks stay with the main agent; complex work may delegate bounded slices. if you ask to keep work in the main agent only, delegation is disabled for that entire scope (including retries and review).

## hooks and verification

all native adapters share [`hooks/core.cjs`](./hooks/core.cjs), [`hooks/policy.cjs`](./hooks/policy.cjs), and [`skills/verify/scripts/check.cjs`](./skills/verify/scripts/check.cjs). [`hooks/gate.cjs`](./hooks/gate.cjs) translates claude code and antigravity hook protocols; [`dsh/index.js`](./dsh/index.js) registers the same logic in dsh; [`hooks/grok.cjs`](./hooks/grok.cjs) covers both grok build surfaces; [`hooks/codex.cjs`](./hooks/codex.cjs) covers codex.

| claude code | antigravity | deepseek harness | role |
|---|---|---|---|
| `SessionStart` | `SessionStart` | system prompt section `uev:defaults` | loads shared defaults and available project memory summaries (skips agy/dsh subagents). |
| `UserPromptSubmit` | `PreInvocation` (`invocationNum === 0`) | `agent/pre-step` (step 1) | snapshots git baseline and passes checker path (agy preserves baseline across `Stop -> continue`; dsh tracks every repo visited in the turn). |
| `PreToolUse` (`Bash\|PowerShell`) | `PreToolUse` (`run_command`) | `tools.guard` (`bash`, `pwsh`, `terminal_send`) | blocks direct destructive git calls (`push --force`, `reset --hard`, `clean -f`); allows simple dry runs. fails closed (including subagents). |
| `Stop` | `Stop` (`decision: "continue"`) | `agent/turn-stopping` + `agent.steer` | checks evidence, reruns bound checks, flags weakened tests and warns after repeated failures. Requests at most one project memory review per main-agent turn. |

grok build terminal ui uses the same four roles with `SessionStart` / `UserPromptSubmit` / `PreToolUse` / `Stop`. the agents window uses `sessionStart` / `beforeSubmitPrompt` / `beforeShellExecution`+`preToolUse` / `stop`. codex uses `SessionStart` / `UserPromptSubmit` / `PreToolUse` (`Bash`) / `Stop`.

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

- verification state and learning progress live in `~/.uev/` (override with an absolute `UEV_HOME`). project memory lives inside the project under `memory/`. command output is not stored and free-form arguments are masked in summaries.
- turn-start scans use metadata for untracked files over 10 MiB; formal checks, `status`, and before/after proofs always hash file contents.
- markdown-only edits skip unbound checks unless test/verification files are touched.
- in dsh, successful verification and missing-baseline notices go to the host log. project memory can request a review even when verification succeeds.
- local hooks catch laziness, not determined bypasses or semantic bugs. protect critical releases with independent ci.

## make it yours

run `/uev:understand` (or `/understand` in dsh) manually—never on every routine task.

- with no extra instruction, it checks both scopes. existing project memories go straight to organization. otherwise it offers a 5-step menu (mine history, fill gaps, reflect session, incremental archaeology, audit & prune).
- on first creation of personal mode, it **always asks for your handle/name** and defaults to your user-level global skills dir (`~/.claude/skills/`, `~/.dsh/skills/`, or `~/.gemini/config/skills/`), so `/<handle>-mode <task>` works in any project.
- inferred preferences need repeated evidence. explicit decisions can stand alone. review separate personal and project proposals before saving. only manual understand manages personal mode.
- project-specific mistakes route by leverage: architecture first, then types/lint/tests, then project rules (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`), and personal preferences last.

## incremental learning

Ask understand to mine history or run incremental archaeology. Both use [history.cjs](./skills/understand/scripts/history.cjs) within the authorized project and host, optionally limited to one session. The first run can include all eligible user inputs in scope. Later runs skip analyzed inputs while picking up additions and edits, even in old sessions. For example, after 20 inputs have been analyzed, appending three and editing one returns four inputs.

The agent reads batches with `read HOST [SESSION]` and confirms each fully analyzed batch with `ack HOST SESSION TOKEN`. An interrupted or partial batch stays pending. A completed batch counts even if no rule changes or you decline the proposed edit. If the batch changes before confirmation, read it again. Progress is independent of project memory (Beta). Recall, current-session reflection and Stop reminders never advance it.

`~/.uev/history/` (or `UEV_HOME/history/`) stores fingerprints of message IDs and text, separated by project root, host and session. It stores no transcript copies. Claude requires human origin metadata. DSH uses completed turns from v4 Zstd logs. AGY checks both Antigravity stores for readable, completed user steps using SQLite. Grok Build reads Terminal UI `updates.jsonl` and Agents Window `<user_query>` transcripts. Codex reads `~/.codex/sessions` rollouts whose `session_meta.cwd` matches the project. Missing or unreadable logs and files over 64 MiB can leave gaps.

## project memory (Beta)

Project memory is enabled by default whenever this version is installed, with or without a `memory/` directory. Until topics exist, SessionStart injects a short enabled notice and each main-agent turn gets at most one end-of-turn memory review reminder after verification. `memory.cjs list` is read-only and never creates the directory; the first project-memory summary run uses `memory.cjs init` (or an approved `create`) to create `memory/`. If `memory/` is inaccessible or contains only unrecognized entries, the startup notice flags the conflict. Review stays enabled, but the agent must leave the path untouched and summarize in chat. Files live in the Git worktree root (outside Git, use the working directory), so check what you share before committing.

Keep one subject per `memory/<name>/MEMORY.md`. Use two single-line frontmatter fields and a concise body. Link optional `references/` only for essential detail.

```markdown
---
name: build
description: Read when changing build dependencies.
---
Keep the build offline so clean installs work in isolated environments.
```

Native hooks inject names and summaries only, using a 4 KiB budget with an overflow notice. Read relevant bodies on demand. The CLI limits names to 64 kebab-case characters, summaries to 160 characters and bodies to 1,800 characters. Run `node skills/understand/scripts/memory.cjs list` or `--help` for the reviewed revision and edit commands. Delete refuses topics with supporting files. Approval and semantic organization depend on the agent. The script checks structure and stale revisions.

Native hooks request at most one extra model step per main-agent turn after verification, regardless of wording. If verification exhausts its retries, the turn ends with the failure notice and skips memory review. The model decides whether to propose a project-only update for approval or finish silently. Hooks never write memories. DSH uses the defaults section for loading and the enforcement lifecycle for reminders.

## recall

Execute checks current context first. For missing history it can search the requested project, including a different explicitly identified project. Example from the plugin root:

```bash
node skills/execute/scripts/recall.cjs agy "/path/to/project" "rollback" "SQLite" "migration"
```

The agent chooses search terms from the task. Each argument is one case-insensitive literal word or phrase. Any match qualifies. More distinct matches in the same message rank first, then more recently modified logs. Recall returns up to 12 excerpts (3 per session) and leaves learning progress unchanged.

Default local stores only. Claude reads project JSONL, DSH v4 needs native Node zstd and AGY searches desktop and CLI logs using Node SQLite. AGY requires a single matching workspace and merges mirrored hits. Grok Build reads Terminal UI session directories and Agents Window transcripts (refusing ambiguous slug collisions without workspace metadata). Codex reads date-partitioned rollout JSONL and skips subagent threads. Use a recent Node with these built-ins for every host. Unsupported layouts, sessions over 64 MiB, missing transcripts or mismatched working directories can leave gaps. Check the original evidence before resuming.

## self-check

```bash
node tests/check.cjs     # includes the simulated DSH suite and Grok/Codex host suite when present
node --test --test-reporter=tap tests/memory.cjs # project memory, hooks, recall and incremental learning
node tests/dsh.mjs       # dsh bundle suite only (ships in the uev-dsh archive)
node tests/hosts.cjs     # cross-host suite, source checkout only
python scripts/package.py # rebuilds all archives into dist/
```

## license

[MIT + No Capture License (MITNC-1.1)](./LICENSE) (`LicenseRef-MITNC-1.1`, source-available license, not OSI open source).
