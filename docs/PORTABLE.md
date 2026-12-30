# uev 0.2.5 · portable agent skills

three standalone skills for any host that can read markdown (cursor, codex, antigravity, and others). they share one defaults file at `skills/understand/references/defaults.md` and never touch your global config, read unrelated projects, call a specific model, or install background services.

by default, agents reply in simplified chinese, lead with the result, aim for 200 chinese characters and at most three key points, and explain unfamiliar terms in plain words.

simple tasks stay with the main agent. complex work may delegate bounded investigation, implementation, or independent review when useful and authorized. if you assign work to the main agent alone, delegation is disabled for that entire scope—including retries and review.

install all three skills together. each skill links to `skills/understand/references/defaults.md` via a relative path; if your host blocks cross-directory reads, paste `defaults.md` into your project rules once.

## install

copy the three folders inside `skills/` (`understand/`, `execute/`, `verify/`) into the skills directory your host reads, checking for name conflicts first.

prefer `.agents/skills/` at the project root for hosts that follow the shared convention, or your host's own skills directory. reload skills after copying. if you already installed the claude code plugin, do not install the portable copy twice.

with node.js 18+, run the bundled installer from the extracted archive or repo root. it refuses to overwrite existing directories and never modifies global rules:

```bash
node install.cjs "/path/to/project/.agents/skills"
```

## daily use

on hosts with automatic skill discovery, describe the outcome you want. if your host needs an explicit pointer, add this line to your project rules (adjust the path if installed elsewhere):

> Read .agents/skills/understand/references/defaults.md once per context. Use execute for delivery and verify for acceptance. Run understand only when the user explicitly invokes it to calibrate preferences, goals or rules. Keep discussions read-only.

| request | skill |
| --- | --- |
| `understand` (no extra instructions) | checks current state read-only, lists the 5 steps (mine history, fill gaps, reflect session, incremental archaeology, audit & prune), and recommends one |
| mine history and calibrate my `<handle>-mode` skill (asks for your handle on first creation and defaults to your user-level global skills directory) | understand (manual) |
| turn the mistakes I just corrected into checks or tests first, and prose only if needed | understand (manual) |
| audit and prune `<handle>-mode` and project rules for contradictions, stale items, or code-enforced text | understand (manual) |
| fix the csv export dropping its last row and preserve sorting | execute |
| verify the export with an independent reader without editing code | verify |

## optional verification script

in a git repository with node.js 18+, run trusted project checks through the bundled checker. the example assumes `.agents/skills/` at the repo root:

```bash
node .agents/skills/verify/scripts/check.cjs run -- node --test --test-reporter=tap
node .agents/skills/verify/scripts/check.cjs status
```

- checks run from the git root and verify HEAD plus working-tree content hashes.
- requires a complete, flat **TAP 13/14** report—exit code 0 alone never passes.
- rejects empty no-ops, git queries, inline node evals, syntax-only checks, and shell wrappers (`cmd.exe`, `bash`, `sh`, `pwsh`).
- edits made during a check invalidate the run and print up to six changed paths.
- on windows, common `npm`, `pnpm`, and `yarn` test/run scripts fall back safely when direct launch fails.
- state lives outside the repo in `~/.uev/` (override with an absolute `UEV_HOME`).

use `bind -- <command> <args>` only in a trusted repository with explicit approval. it locks both the command and the exact set of passing cases; missing, skipped, or substituted cases fail later runs. if the claude code plugin is also active, bound commands run automatically under your user account. keep secrets out of arguments. run `unbind` to clear.

the portable package ships no host hooks and does not automatically scan test edits. protect critical merges with independent ci. without git or node, verify real behavior directly and report the limits.

## license

[MIT + No Capture License (MITNC-1.1)](../LICENSE) (`LicenseRef-MITNC-1.1`, source-available license, not OSI open source).
