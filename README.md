# uev

five small skills and a thin set of git-backed hooks for ai coding agents: **understand**, **execute**, **verify**, **acceptance**, and **simplify**. ships native adapters for claude code, antigravity (agy), deepseek harness (dsh), grok build, and codex, plus portable skills for any markdown host.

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
# or pass uev-claude-1.1.3.zip
```

run `/hooks` to confirm all four hooks loaded.

### antigravity (agy)

install as a native plugin (uses root [`hooks.json`](https://github.com/JiaMingWang-CN/UEV/blob/main/hooks.json)):

```bash
node install.cjs --agy
node install.cjs --agy --force                              # update
node install.cjs --agy "/path/to/project/.agents/plugins/uev" # workspace scope
```

or extract `uev-antigravity-1.1.3.zip` into `~/.gemini/config/plugins/uev`.

### deepseek harness (dsh)

requires `^0.4.1-alpha.1` (`engines.dsh`). open **Plugins** -> **Add plugin** and pick this repo directory (or the directory extracted from `uev-dsh-1.1.3.zip`); from an agent with the plugin manager tool, call `plugin_manager` with `action: "install_bundle"` and this directory as `target`. a local install links the profile to this directory, so moving or deleting it breaks the plugin.

installs as `uev-dsh`. start a new session: all five skills work as `/understand`, `/execute`, `/verify`, `/acceptance`, `/simplify`, while the model-facing skill catalog lists only `execute` and `verify` (`understand`, `acceptance` and `simplify` are manual-only); the host also gains the `uev_check` tool, the git guard, and turn-end verification. see [docs/DSH.md](./docs/DSH.md) for lifecycle, `uev_check`, config keys, and limits.

### grok build

grok build has two hook surfaces. install the matching plugin, or add this repo as a marketplace:

```bash
node install.cjs --grok      # Terminal UI → ~/.grok/plugins/uev
node install.cjs --cursor    # Agents Window → ~/.cursor/plugins/uev
node install.cjs --cursor-cloud /path/to/repo   # cloud agents: repo hooks + alwaysApply rule (commit & push)
```

see [docs/GROK.md](./docs/GROK.md) and [docs/GROK.zh.md](./docs/GROK.zh.md) for events, session stores, and limits. a simplified chinese overview is in [README.zh.md](https://github.com/JiaMingWang-CN/UEV/blob/main/README.zh.md).

### codex

```bash
node install.cjs --codex     # ~/.codex/plugins/uev
# or: codex plugin marketplace add JiaMingWang-CN/UEV
```

enable the plugin, then trust the hooks with `/hooks`. see [docs/CODEX.md](./docs/CODEX.md) and [docs/CODEX.zh.md](./docs/CODEX.zh.md).

### other hosts

root [`plugin.json`](https://github.com/JiaMingWang-CN/UEV/blob/main/plugin.json) follows [agent plugins 1.0](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json) and stays in sync with [`.claude-plugin/plugin.json`](https://github.com/JiaMingWang-CN/UEV/blob/main/.claude-plugin/plugin.json). for any other markdown host:

```bash
node install.cjs "/path/to/project/.agents/skills"
```

see [docs/PORTABLE.md](./docs/PORTABLE.md) for portable setup details.

## skills

all five skill bodies share [`skills/understand/references/defaults.md`](./skills/understand/references/defaults.md). by default, agents reply in simplified chinese, lead with the result, aim for 200 chinese characters and at most three key points, and explain unfamiliar terms in plain words.

| skill | trigger | use it when |
|---|---|---|
| [`understand`](./skills/understand/SKILL.md) | manual only (`disable-model-invocation: true`) | mining authorized project history, filling gaps with brief multiple-choice questions, reflecting on corrections, incremental archaeology, or pruning stale rules into `<handle>-mode` and project checks. |
| [`execute`](./skills/execute/SKILL.md) | auto or command | deliver changes, resume work or [recall](#recall) earlier decisions in a specified project. |
| [`verify`](./skills/verify/SKILL.md) | auto or command | reviewing the full diff before handoff, verifying real behavior from the true entry point, flagging removed/skipped/weakened tests, or building a missing repeatable check. |
| [`acceptance`](./skills/acceptance/SKILL.md) | manual only | build or maintain the project's own control tool and feature map, so agents can drive the real app. |
| [`simplify`](./skills/simplify/SKILL.md) | manual only | remove verified dead code and redundancy while preserving behavior. |

Use `$simplify src/` in Codex to limit cleanup to a directory. Omit the scope to inspect the project. Ask for review only to get findings without edits.

claude code and agy prefix commands as `/uev:understand`, `/uev:execute`, `/uev:verify`, `/uev:acceptance`, `/uev:simplify`; dsh uses bare names (`/understand`, `/execute`, `/verify`, `/acceptance`, `/simplify`). simple tasks stay with the main agent; complex work may delegate bounded slices. if you ask to keep work in the main agent only, delegation is disabled for that entire scope (including retries and review).

## review and handoff

`verify` reviews the full diff and affected behavior once the implementation is ready. After a small fix, recheck the original failure and possible regressions, then rerun required checks. Repeat the full review for new behavior, a redesign or a large new diff.

Report **FAIL** for confirmed blockers and **UNVERIFIED** for missing evidence or pending review. Once review is complete, acceptance criteria are met and required checks pass, use **PASS** or **PASS WITH NOTES** for non-blocking follow-ups. Pre-existing issues block only when the change copies or newly exposes them. These are review instructions for the agent. The checker reports test evidence separately.

## live acceptance

run `acceptance` once per project. it reads the repository, asks you to approve the first feature map, then writes:

| file | purpose |
|---|---|
| `.uev/control.mjs` | [runner](./skills/acceptance/scripts/control.mjs): isolated start, health check, journeys, evidence, cleanup. replaceable, never edited. |
| `.uev/journeys.mjs` | how to start this app and drive each automated path. |
| `.uev/features/*.md` | what users can do, how they get there and what proves it works. |

```bash
node .uev/control.mjs list            # map and journeys must agree
node .uev/control.mjs run [ID ...]    # drive the app, print flat TAP
node .uev/control.mjs up              # keep it running for manual browser driving, then: down RUN
```

Commit these files. When a native session loads UEV startup context and finds `.uev/control.mjs` at the project root, it reminds the agent to list and run affected journeys. The reminder runs no code from the project and registers no checks. Portable installs and managed Grok cloud sessions lack this reminder.

`verify` can reuse existing journeys without asking each time. Changing expected results, taking irreversible actions or registering automatic checks requires approval. Run `acceptance` again when the map falls behind the app.

Refresh existing projects using the updated skill's `init` command. Existing journeys are preserved. `ctx.exec` expects exit 0 unless the journey declares another expected status, e.g. `{ expectedCode: 1 }`. Evidence is checked again after cleanup. Use `ctx.waitFor` for retryable command probes. Await every `ctx.exec`. A terminated command timeout fails its step. A journey or reset deadline stops later journeys and lists them as not run.

the runner rejects a journey that hangs or saves no evidence, and reports manual entries as not covered. evidence stays in `~/.uev/acceptance/<project>/<run>/` (or `$UEV_HOME/acceptance/<project>/<run>/`). known credential headers are redacted, other content is stored as is, so use test accounts. `run` output works with the checker, so a few fast journeys can be registered for turn-end checks (about 80 seconds). host-browser entries still depend on the agent looking at the result.

the design follows lauren tan's [verification skill](https://github.com/cursor/plugins/tree/main/pstack/skills/create-verification-skill): a control cli plus a feature map.

## hooks and verification

all native adapters share [`hooks/core.cjs`](./hooks/core.cjs), [`hooks/policy.cjs`](./hooks/policy.cjs), and [`skills/verify/scripts/check.cjs`](./skills/verify/scripts/check.cjs). [`hooks/gate.cjs`](https://github.com/JiaMingWang-CN/UEV/blob/main/hooks/gate.cjs) translates claude code and antigravity hook protocols; [`dsh/index.js`](https://github.com/JiaMingWang-CN/UEV/blob/main/dsh/index.js) registers the same logic in dsh; [`hooks/grok.cjs`](https://github.com/JiaMingWang-CN/UEV/blob/main/hooks/grok.cjs) covers both grok build surfaces; [`hooks/codex.cjs`](https://github.com/JiaMingWang-CN/UEV/blob/main/hooks/codex.cjs) covers codex.

| claude code | antigravity | deepseek harness | role |
|---|---|---|---|
| `SessionStart` | `SessionStart` | system prompt section `uev:defaults` | loads shared defaults, the runner reminder when available and project memory summaries (skips agy/dsh subagents). |
| `UserPromptSubmit` | `PreInvocation` (`invocationNum === 0`) | `agent/pre-step` (step 1) | snapshots git baseline and passes checker path (agy preserves baseline across `Stop -> continue`; dsh tracks every repo visited in the turn). |
| `PreToolUse` (`Bash\|PowerShell`) | `PreToolUse` (`run_command`) | `tools.guard` (`bash`, `pwsh`, `terminal_send`) | blocks direct destructive git calls (`push --force`, `reset --hard`, `clean -f`); allows simple dry runs. fails closed (including subagents). |
| `Stop` | `Stop` (`decision: "continue"`) | `agent/turn-stopping` + `agent.steer` | checks evidence, reruns bound checks, flags weakened tests and warns after repeated failures. |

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
- DSH logs successful verification and missing baselines. A failed, blocked or invalid check is recorded for diagnostics only. Stop does not rerun the same failed bound command on the same snapshot in the same turn. Fix the cause before retrying.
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

Project memory is enabled by default whenever this version is installed, with or without a `memory/` directory. Until topics exist, SessionStart injects a short enabled notice. `memory.cjs list` is read-only and never creates the directory; the first project-memory summary run uses `memory.cjs init` (or an approved `create`) to create `memory/`. If `memory/` is inaccessible or contains only unrecognized entries, the startup notice flags the conflict. Leave the path untouched. During a manual review, summarize in chat instead. Files live in the Git worktree root (outside Git, use the working directory), so check what you share before committing.

Keep one subject per `memory/<name>/MEMORY.md`. Use two single-line frontmatter fields and a concise body. Link optional `references/` only for essential detail.

```markdown
---
name: build
description: Read when changing build dependencies.
---
Keep the build offline so clean installs work in isolated environments.
```

Native hooks inject names and summaries only, using a 4 KiB budget with an overflow notice. Read relevant bodies on demand. The CLI limits names to 64 kebab-case characters, summaries to 160 characters and bodies to 1,800 characters. Run `node skills/understand/scripts/memory.cjs list` or `--help` for the reviewed revision and edit commands. Delete refuses topics with supporting files. Approval and semantic organization depend on the agent. The script checks structure and stale revisions.

Only an explicit invocation of Understand triggers project memory review and update proposals. Ordinary turns can use existing topics. Hooks never write memories or start a follow-up for memory review.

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
node --test --test-reporter=tap tests/acceptance.cjs # control runner against a live sample app
node --test --test-reporter=tap tests/cloud.cjs # cloud agent hooks, source checkout only
node tests/dsh.mjs       # dsh bundle suite only (ships in the uev-dsh archive)
node tests/hosts.cjs     # cross-host suite, source checkout only
python scripts/package.py # rebuilds all archives into dist/
```

## license

[MIT + No Capture License (MITNC-1.1)](./LICENSE) (`LicenseRef-MITNC-1.1`, source-available license, not OSI open source).
