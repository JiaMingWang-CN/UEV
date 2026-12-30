# uev 1.0.0 · portable agent skills

three standalone markdown skills (`understand`, `execute`, `verify`) sharing `skills/understand/references/defaults.md`. works on any host that reads markdown skills—if you already use a native adapter (claude code, antigravity, or deepseek harness), don't install this portable copy twice.

## install

copy the three folders in `skills/` into your host's skills directory (prefer `.agents/skills/` at project root), or run the bundled installer (refuses to overwrite existing dirs, never edits global rules):

```bash
node install.cjs "/path/to/project/.agents/skills"
```

- for antigravity with lifecycle hooks: run `node install.cjs --agy` from the repo or `uev-antigravity` archive.
- for deepseek harness: install the `uev-dsh` bundle instead (see [DSH.md](./DSH.md)).
- if your host blocks cross-directory reads, paste `skills/understand/references/defaults.md` into your project rules once.

if your host lacks automatic skill discovery, add this line to your project rules:

> Read .agents/skills/understand/references/defaults.md once per context. Use execute for delivery and verify for acceptance. Run understand only when the user explicitly invokes it to calibrate preferences, goals or rules. Keep discussions read-only.

## optional checker

in a git repo with node.js 18+:

```bash
node .agents/skills/verify/scripts/check.cjs run -- node --test --test-reporter=tap
node .agents/skills/verify/scripts/check.cjs status
```

requires a complete flat **TAP 13/14** report (exit code 0 alone never passes) and rejects shell wrappers, git queries, inline evals, and syntax-only checks. state lives in `~/.uev/` (`UEV_HOME` overrides it). use `bind -- <cmd> <args>` only in trusted repos with explicit approval; `unbind` clears it.

portable installs ship no host hooks or automatic test-diff scanning. protect critical merges with independent ci.

## license

[MIT + No Capture License (MITNC-1.1)](../LICENSE) (`LicenseRef-MITNC-1.1`, source-available license, not OSI open source).
