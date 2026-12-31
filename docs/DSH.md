# uev in deepseek harness (dsh)

`uev-dsh` is the native DeepSeek Harness host bundle (`engines.dsh`: `^0.4.1-alpha.1`). it shares `hooks/core.cjs`, `hooks/policy.cjs`, and `skills/verify/scripts/check.cjs` with the Claude Code and Antigravity adapters—see [../README.md](../README.md) for skill design, TAP verification rules, and shared state limits.

## install

in the running profile open **Plugins** -> **Add plugin** and choose this repository directory (or the directory extracted from `uev-dsh-<version>.zip`). from an agent with the plugin manager tool, call `plugin_manager` with `action: "install_bundle"` and this directory as `target`.

a local-directory install links the profile to this package (`source: link:<this directory>`): moving or deleting the directory breaks the installed plugin. the bundle installs as `uev-dsh`; start a new session to load it. disabling `uev-dsh` removes its contributions without deleting `~/.uev`.

all three skills are available as `/understand`, `/execute`, and `/verify`. only `execute` and `verify` appear in the model-facing skill catalog; `understand` is user-invocable only.

## memory and history

- **Incremental learning** runs only when you ask `/understand` to mine history. It reads user inputs from completed DSH v4 turns in the authorized project or session. Use Node.js 24+ with native Zstd. After each successful batch, UEV saves fingerprints under `~/.uev/history/` (or `UEV_HOME/history/`), separated by project, host and session. New and edited inputs remain eligible. Failed batches stay pending even if earlier batches succeeded.
- **Recall** in `/execute` checks the current conversation first and can search a different project you identify. Recall and current-session reflection leave learning progress unchanged.
- **Project memory (Beta)** is enabled by default. The first summary creates `memory/` if missing. Topics live in `memory/<name>/MEMORY.md`. The main agent receives names and descriptions for the active project and reads relevant bodies on demand. Each tracked turn requests at most one extra model step after verification to consider a project-only update, regardless of wording. The agent asks before writing. Personal mode changes require `/understand`.

## contributions

| contribution | mechanism | notes |
| --- | --- | --- |
| `understand`, `execute`, `verify` | `ctx.skills.register` | bare names, all user-invocable; `understand` is manual-only and absent from the model catalog. |
| `uev:defaults` section | `ctx.systemPrompt.section` | main agents only; skipped for subagents. |
| destructive-git guard | `ctx.tools.guard` | synchronous on `bash`, `pwsh` (`command`), and `terminal_send` (`text`), including subagents and programmatic calls. |
| `uev_check` tool | `ctx.tools.register` | wraps `check.cjs` with `run`, `bind`, `status`, `unbind`. |
| turn-end verification | `agent/pre-step` + `agent/turn-stopping` | captures a baseline at step 1, tracks every Git repository visited during the turn, and steers on failure via `agent.steer`. |

at turn end, unchanged projects and markdown-only changes without a registered check pass. a changed project needs a current flat TAP 13/14 report; if a registered check exists and evidence is missing, UEV runs it as a child process and awaits it. a failing stop steers the running turn, up to `maxBlocks`; after that the model is told to report the unverified result. pending-review outcomes (edited acceptance baseline, removed/skipped tests, weakened assertions) are relayed to the model, then a fresh baseline is armed so any edits made while relaying still need new evidence.

## uev_check

```text
uev_check { action: "run", command: ["node", "--test", "--test-reporter=tap"] }
uev_check { action: "run" }                  # registered command
uev_check { action: "bind", command: [...] } # explicit user approval only; no secrets
uev_check { action: "status" }
uev_check { action: "unbind" }
```

optional `cwd` targets a specific git directory instead of the session working directory. command output is capped by `outputMaxChars`. `status` reports "not verified" when no valid report exists for the current worktree; that is not a check failure.

## configuration

override the `uev-dsh` row in your profile patch (no Config schema is exported to stay dependency-free; invalid types fall back to defaults):

```yaml
- id: uev-dsh
  config:
    guardDestructiveGit: true
    enforce: true
    defaults: true
    skills: true
    checkerTool: true
    autoRunBoundChecks: true
    autoRunTimeoutMs: 90000
    toolTimeoutMs: 0
    maxBlocks: 2
    outputMaxChars: 12000
```

| key | default | meaning |
| --- | --- | --- |
| `guardDestructiveGit` | `true` | enable synchronous destructive-git guard. |
| `enforce` | `true` | capture baselines, verify at turn end and request project memory review unless verification exhausted its retries. |
| `defaults` | `true` | inject the `uev:defaults` section including available project memory summaries. |
| `skills` | `true` | register the three bundled skills. |
| `checkerTool` | `true` | register the `uev_check` tool. |
| `autoRunBoundChecks` | `true` | auto-run bound checks at turn end when evidence is missing. |
| `autoRunTimeoutMs` | `90000` | timeout (ms) for one automatic bound-check run. |
| `toolTimeoutMs` | `0` | timeout (ms) for `uev_check` (`0` = no plugin cap; abort signal still cancels). |
| `maxBlocks` | `2` | failed stops before automatic retries end. |
| `outputMaxChars` | `12000` | max characters returned from `uev_check`. |

## dsh-specific limits

- spawns `process.execPath` with `ELECTRON_RUN_AS_NODE=1` so checks work from both desktop Electron and CLI hosts without blocking the event loop.
- DSH logs successful verification and missing baselines. UEV uses `agent.steer` for failed checks, exhausted retries, pending review and the optional project memory reminder. The reminder does not count toward `maxBlocks`.
- `uev_check` may be called by subagents, while turn-end verification runs on main agents only.
- a turn already in progress when the bundle loads has no baseline and closes unchecked; the host log records `UEV 未获取本轮起点，未自动验收。`.
- if a tracked git directory disappears or stops being a git repo mid-turn, verification fails for that project.
