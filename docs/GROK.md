# uev in grok build

uev ships two native Grok Build adapters that share `hooks/core.cjs`, `hooks/policy.cjs`, and `skills/verify/scripts/check.cjs` with the other hosts. Grok Build has two hook surfaces with different event names and JSON contracts; a hook written for one surface does not run unchanged on the other.

| surface | config | events used by uev |
| --- | --- | --- |
| Terminal UI (`grok`) | plugin `hooks/grok-tui.json`, or `~/.grok/hooks/*.json` | `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `Stop` |
| Agents Window | plugin `hooks/grok-window.json`, or `.cursor/hooks.json` | `sessionStart`, `beforeSubmitPrompt`, `beforeShellExecution`, `preToolUse`, `stop` |

Skills load from the plugin `skills/` directory. User-level personal mode defaults to `~/.grok/skills/` on the Terminal UI and `~/.agents/skills/` when you want both surfaces to see the skill.

## install

Terminal UI, from this repo or `uev-grok-<version>.zip`:

```bash
node install.cjs --grok
node install.cjs --grok --force
```

Default target: `~/.grok/plugins/uev` (auto-trusted). Grok Build 2.0.31 still requires `uev` in `~/.grok/config.toml` `[plugins].enabled` before a new session loads it. Project copies under `.grok/plugins/` need `/hooks-trust`.

Agents Window:

```bash
node install.cjs --cursor
node install.cjs --cursor --force
```

Default target: `~/.cursor/plugins/uev`. You can also add this repository as a marketplace (`.grok-plugin/marketplace.json` for the Terminal UI, `.cursor-plugin/marketplace.json` for the Agents Window). Local plugin hooks apply on the desktop only; for cloud agents run the repository installer below.

### Cloud agents

Cloud agents do not load your local plugins or user-level `~/.cursor/hooks.json`, and they skip `sessionStart` and read-only exploratory turns. UEV adapts to cloud through repository files instead of the desktop plugin. From this repository (or from `uev-grok-<version>.zip`), run:

```bash
node install.cjs --cursor-cloud /path/to/repo
node install.cjs --cursor-cloud --force /path/to/repo   # update; non-force refuses existing installs
```

The flag writes three managed pieces into the target repository (default: current directory):

- `.cursor/uev/`: a self-contained runtime (`hooks/grok.cjs`, `core.cjs`, `policy.cjs`, `io.cjs`, and `skills/`).
- `.cursor/rules/uev-cloud.mdc`: an `alwaysApply: true` project rule carrying `defaults.md`, the usage defaults, the checker command (`node .cursor/uev/skills/verify/scripts/check.cjs`), and pointers to `execute`, `verify` and manually invoked `acceptance` and `simplify` `SKILL.md` files.
- `.cursor/hooks.json`: command hooks with project-root-relative paths (`node ".cursor/uev/hooks/grok.cjs"`), merging with and preserving non-UEV entries. Wired events are `sessionStart` (ignored by managed cloud, used by local and Self-Hosted workers), `beforeSubmitPrompt`, `beforeShellExecution` (`failClosed: true`), `preToolUse` (`failClosed: true`, no matcher so baselines are captured before edits of any tool), and `stop` (`loop_limit: 5`).

**Commit and push all three paths to the branch your cloud agents run** before starting a new cloud session. Installing into each repository is required in multi-repo environments; each repo's `.cursor/hooks.json` runs from that repo's folder.

How cloud gaps are bridged:

- **Defaults without `sessionStart`**: the `alwaysApply` rule is part of the model context from the first turn, including read-only exploratory turns where no hook runs.
- **Baseline without `sessionStart` or a prompt hook**: `beforeSubmitPrompt` records the turn baseline. If hooks only start once the VM becomes writable (so `beforeSubmitPrompt` never ran for the active turn), the first `preToolUse` or `beforeShellExecution` snapshots the baseline lazily before the first edit or shell command.
- **Follow-ups keep the baseline**: when `stop` returns a `followup_message` (unverified changes), UEV stores that exact text. If `beforeSubmitPrompt` fires again for the auto-submitted follow-up, UEV clears the continuation flag without resetting the baseline or the block count, so unverified edits cannot be laundered into a new baseline.
- **Multi-repo baselines**: hooks for different repositories in the same cloud conversation share a `conversation_id`; UEV keeps baselines per repository (merged by `generation_id` and on tool events) instead of letting one repo's prompt hook overwrite another's.

Cloud limits that remain:

- The cloud VM must have **Node.js 18+ and git**. Because shell hooks set `failClosed: true`, a custom image without `node` on `PATH` will deny shell commands; add Node in `.cursor/environment.json` `baseInstall`/`install` or a Dockerfile before pushing hooks.
- During read-only exploratory turns no hooks run at all, but no files or shell commands can be modified from them. Git guard and verification apply from the first writable tool call.
- Turn baselines and check receipts are stored under the VM user's `~/.uev` (or `UEV_HOME`), not synced to your laptop. History mining and recall (`recall.cjs`, `history.cjs`) read local desktop Agents Window and TUI stores only; cloud transcripts live on the VM (`transcript_path` / `CURSOR_TRANSCRIPT_PATH`) and are not harvested locally by UEV.
- Enterprise teams may alternatively distribute equivalent commands as team or managed hooks from the dashboard, but the script paths must still resolve inside the VM; repository project hooks are the self-contained path.

## lifecycle

Both surfaces run [`hooks/grok.cjs`](https://github.com/JiaMingWang-CN/UEV/blob/main/hooks/grok.cjs). Grok Build 2.0.31 reads the root `plugin.json` before `.grok-plugin/plugin.json`. That root file has no `hooks` override, so a full-repo plugin install falls back to `hooks/hooks.json`. That file now starts [`hooks/dispatch.cjs`](https://github.com/JiaMingWang-CN/UEV/blob/main/hooks/dispatch.cjs), which sends Grok payloads to `grok.cjs`. `node install.cjs --grok` omits the root `plugin.json`, so `grok inspect` loads `hooks/grok-tui.json` directly.

| role | Terminal UI | Agents Window |
| --- | --- | --- |
| load defaults and project memory | `SessionStart` emits Claude-style `additionalContext`. Current Terminal UI docs treat SessionStart stdout as passive, so the five skills remain the reliable delivery path. | `sessionStart` returns `additional_context`. Managed cloud agents do not run `sessionStart`; use `--cursor-cloud` so an `alwaysApply` rule supplies defaults and repository hooks supply enforcement. |
| snapshot git baseline | `UserPromptSubmit` records the turn. An allowing Terminal UI hook cannot inject `additionalContext`. | `beforeSubmitPrompt` records the turn and returns `{ "continue": true }`. This event cannot inject model context. |
| block destructive git | `PreToolUse` on `Bash` / `run_terminal_command`. Deny with `{ "decision": "deny", "reason": "..." }`. | `beforeShellExecution` and `preToolUse` (`Shell`). Deny with `{ "permission": "deny" }`. |
| verify before the turn ends | `Stop` with `reason: "end_turn"`. `{ "decision": "block", "reason": "..." }` keeps the agent working. Success notices go to stderr because Stop `additionalContext` would continue the turn. Pending `backgroundTasks` keep the baseline. | `stop` with `status: "completed"`. A non-empty `followup_message` continues the loop. |

Subagents still hit the git guard. Turn-end verification runs on the main agent only.

## history and recall

`history.cjs` / `recall.cjs` host `grok` reads:

- Terminal UI sessions under `$GROK_HOME/sessions/<percent-encoded-cwd>/<session-id>/updates.jsonl` (default `GROK_HOME` is `~/.grok`). User text comes from `user_message_chunk` rows. `hideFromScrollback` and `hostTurn` rows are ignored. Subagent `session_kind` values are skipped.
- Agents Window transcripts under `~/.cursor/projects/<slug>/agent-transcripts/` and the Grok Build copies under `~/.grok/agent-host/projects/` and `~/.grok/agent-host-daemon/projects/`. Only `<user_query>` text is treated as a user input. Subagent transcripts are skipped.

Use Node.js 18+ for the hooks. Session logs larger than 64 MiB are skipped.

## limits

- Terminal UI project hooks need folder trust. Agents Window permission hooks fail closed on malformed JSON.
- Cloud agents skip `sessionStart` / `sessionEnd` and load only repository/team/managed command hooks. Install repository hooks with `node install.cjs --cursor-cloud` (see [Cloud agents](#cloud-agents)); defaults come from the `alwaysApply` rule, and baselines come from `beforeSubmitPrompt` plus lazy first-tool snapshots.
- Local hooks catch skipped checks, not a determined bypass. Keep independent CI for releases.
