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

Default target: `~/.cursor/plugins/uev`. You can also add this repository as a marketplace (`.grok-plugin/marketplace.json` for the Terminal UI, `.cursor-plugin/marketplace.json` for the Agents Window).

## lifecycle

Both surfaces run [`hooks/grok.cjs`](../hooks/grok.cjs). Grok Build 2.0.31 reads the root `plugin.json` before `.grok-plugin/plugin.json`. That root file has no `hooks` override, so a full-repo plugin install falls back to `hooks/hooks.json`. That file now starts [`hooks/dispatch.cjs`](../hooks/dispatch.cjs), which sends Grok payloads to `grok.cjs`. `node install.cjs --grok` omits the root `plugin.json`, so `grok inspect` loads `hooks/grok-tui.json` directly.

| role | Terminal UI | Agents Window |
| --- | --- | --- |
| load defaults and project memory | `SessionStart` emits Claude-style `additionalContext`. Current Terminal UI docs treat SessionStart stdout as passive, so the three skills remain the reliable delivery path. | `sessionStart` returns `additional_context`. Cloud agents do not run `sessionStart`. |
| snapshot git baseline | `UserPromptSubmit` records the turn. An allowing Terminal UI hook cannot inject `additionalContext`. | `beforeSubmitPrompt` records the turn and returns `{ "continue": true }`. This event cannot inject model context. |
| block destructive git | `PreToolUse` on `Bash` / `run_terminal_command`. Deny with `{ "decision": "deny", "reason": "..." }`. | `beforeShellExecution` and `preToolUse` (`Shell`). Deny with `{ "permission": "deny" }`. |
| verify before the turn ends | `Stop` with `reason: "end_turn"`. `{ "decision": "block", "reason": "..." }` keeps the agent working. Success notices go to stderr because Stop `additionalContext` would continue the turn. Pending `backgroundTasks` keep the baseline. | `stop` with `status: "completed"`. A non-empty `followup_message` continues the loop. |

Subagents still hit the git guard. Turn-end verification and project-memory reminders run on the main agent only.

## history and recall

`history.cjs` / `recall.cjs` host `grok` reads:

- Terminal UI sessions under `$GROK_HOME/sessions/<percent-encoded-cwd>/<session-id>/updates.jsonl` (default `GROK_HOME` is `~/.grok`). User text comes from `user_message_chunk` rows. `hideFromScrollback` and `hostTurn` rows are ignored. Subagent `session_kind` values are skipped.
- Agents Window transcripts under `~/.cursor/projects/<slug>/agent-transcripts/` and the Grok Build copies under `~/.grok/agent-host/projects/` and `~/.grok/agent-host-daemon/projects/`. Only `<user_query>` text is treated as a user input. Subagent transcripts are skipped.

Use Node.js 18+ for the hooks. Session logs larger than 64 MiB are skipped.

## limits

- Terminal UI project hooks need folder trust. Agents Window permission hooks fail closed on malformed JSON.
- Cloud agents skip `sessionStart` / `sessionEnd`. Baseline capture uses `beforeSubmitPrompt`; defaults then come from skills.
- Local hooks catch skipped checks, not a determined bypass. Keep independent CI for releases.
