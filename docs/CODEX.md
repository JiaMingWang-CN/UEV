# uev in codex

`uev` installs as a Codex plugin. It shares `hooks/core.cjs`, `hooks/policy.cjs`, and `skills/verify/scripts/check.cjs` with the other hosts. Codex lifecycle hooks use the native PascalCase events `SessionStart`, `UserPromptSubmit`, `PreToolUse`, and `Stop`.

The root `plugin.json` declares `extensions.com.openai.hooks`. The compatibility manifest `.codex-plugin/plugin.json` uses the same `./hooks/codex.json` path. Review the four UEV hooks in `/hooks` after installing or updating. Enabled skills alone do not establish that hooks are trusted.

Invoke `$acceptance` explicitly to build or maintain the project control tool and feature map. Invoke `$simplify` to remove redundant code while preserving behavior. Both disable implicit invocation in `agents/openai.yaml`.

Skills load from the plugin `skills/` directory, or from `~/.agents/skills/` and `.agents/skills/` when installed as portable skills. Personal mode defaults to `~/.agents/skills/<handle>-mode/SKILL.md`. Codex can keep `understand` manual-only with `agents/openai.yaml` (`policy.allow_implicit_invocation: false`); the shared skill already sets `disable-model-invocation: true`.

## install

From this repo or `uev-codex-<version>.zip`:

```bash
node install.cjs --codex
node install.cjs --codex --force
```

Default target: `$CODEX_HOME/plugins/uev` (`~/.codex/plugins/uev` when `CODEX_HOME` is unset). Add this repository as a marketplace (`codex plugin marketplace add JiaMingWang-CN/UEV`) or point a personal marketplace at the installed directory. Enable the plugin, then open `/hooks` and trust the UEV hook definitions. Codex skips untrusted non-managed hooks.

## lifecycle

| event | role |
| --- | --- |
| `SessionStart` | Injects shared defaults, usage, and project memory summaries through `hookSpecificOutput.additionalContext`. Subagent starts are ignored here; Codex delivers those on `SubagentStart`. |
| `UserPromptSubmit` | Snapshots the git baseline and, in a repository, injects the checker path. |
| `PreToolUse` (`Bash`) | Denies direct destructive git (`push --force`, `reset --hard`, `clean -f`) with `permissionDecision: "deny"`. Simple dry runs stay allowed. Failures exit 2. |
| `Stop` | Runs the shared verifier. `{ "decision": "block", "reason": "..." }` continues the turn. Success notices use `systemMessage`. Codex expects JSON on stdout for this event. |

Ordinary turns use existing project memory. Only an explicit invocation of Understand triggers review and update proposals. Hooks never write memories.

## history and recall

`history.cjs` / `recall.cjs` host `codex` reads `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl` (and `.jsonl.zst` when Node has native zstd). The first `session_meta` must match the authorized project `cwd`. Subagent rollouts are skipped.

- Legacy sessions: user text comes from `response_item` messages with `role: "user"`.
- Paginated sessions (`history_mode: "paginated"`): user text comes from `event_msg` / `item_completed` / `UserMessage`.

Recall also returns assistant text. Files larger than 64 MiB are skipped. Transcript paths on hook stdin are not a stable interface, so UEV reads the session store directly.

## limits

- Plugin hooks stay inactive until trusted.
- Codex `Stop` continuation uses the hook `reason` as the next prompt.
- Local hooks catch skipped checks, not a determined bypass. Keep independent CI for releases.
