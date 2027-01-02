# uev 1.1.3 · portable agent skills

five standalone markdown skills (`understand`, `execute`, `verify`, `acceptance`, `simplify`) sharing `skills/understand/references/defaults.md`. works on any host that reads markdown skills—if you already use a native adapter (claude code, antigravity, deepseek harness, grok build, or codex), don't install this portable copy twice.

## install

copy the five folders in `skills/` into your host's skills directory (prefer `.agents/skills/` at project root), or run the bundled installer (refuses to overwrite existing dirs, never edits global rules):

```bash
node install.cjs "/path/to/project/.agents/skills"
```

- for antigravity with lifecycle hooks: run `node install.cjs --agy` from the repo or `uev-antigravity` archive.
- for deepseek harness: install the `uev-dsh` bundle instead (see [DSH.md](./DSH.md)).
- for grok build: run `node install.cjs --grok` or `node install.cjs --cursor` (see [GROK.md](https://github.com/JiaMingWang-CN/UEV/blob/main/docs/GROK.md)).
- for codex: run `node install.cjs --codex` (see [CODEX.md](https://github.com/JiaMingWang-CN/UEV/blob/main/docs/CODEX.md)).
- if your host blocks cross-directory reads, paste `skills/understand/references/defaults.md` into your project rules once.

if your host lacks automatic skill discovery, add this line to your project rules:

> Read .agents/skills/understand/references/defaults.md once per context. Use execute for delivery and verify to check changes before handover. Run understand, acceptance and simplify only when the user explicitly invokes them. Keep discussions read-only.

## optional memory and recall

Portable skills have no lifecycle hooks. Use understand to review project memory manually. Read relevant `memory/<name>/MEMORY.md` topics on demand. Run `node skills/understand/scripts/memory.cjs --help` from the unpacked bundle for edit syntax. Execute chooses keywords from the task and searches scoped host history or uses `skills/execute/scripts/recall.cjs` for local Claude Code, AGY desktop and CLI (Node SQLite), DSH v4 (Node zstd), Grok Build and Codex histories.

### incremental learning

Ask understand to mine authorized history for the current project and host. Use Node.js 24+ for every supported store. Keep the five skill folders together because `understand/scripts/history.cjs` uses the Execute and Verify helpers.

The agent acknowledges each fully analyzed batch, even if no edits follow. New or edited user inputs in older sessions remain eligible. Incomplete batches can be retried. Only fingerprints are saved under `~/.uev/history/` (or `UEV_HOME/history/`), separated by project, host and session. Recall and current-session reflection leave progress unchanged. No project memory setup is required.

## optional checker

in a git repo with node.js 18+:

```bash
node .agents/skills/verify/scripts/check.cjs run -- node --test --test-reporter=tap
node .agents/skills/verify/scripts/check.cjs status
```

requires a complete flat **TAP 13/14** report (exit code 0 alone never passes) and rejects shell wrappers, git queries, inline evals, and syntax-only checks. state lives in `~/.uev/` (`UEV_HOME` overrides it). use `bind -- <cmd> <args>` only in trusted repos with explicit approval; `unbind` clears it.

portable installs ship no host hooks or automatic test-diff scanning. protect critical merges with independent ci.

## license

[MIT + No Capture License (MITNC-1.1)](https://github.com/JiaMingWang-CN/UEV/blob/main/LICENSE) (`LicenseRef-MITNC-1.1`, source-available license, not OSI open source).
