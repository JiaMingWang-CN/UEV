'use strict';
// Route a default hooks/hooks.json invocation to the adapter that matches the
// live host. Grok Build 2.0.31 reads the root plugin.json first; that file has
// no hooks override, so Grok falls back to this Claude hook file.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { readStdin } = require('./io.cjs');

function target(input) {
  if (process.env.GROK_HOOK_EVENT || process.env.GROK_PLUGIN_ROOT) return 'grok.cjs';
  if (input && (input.sessionId || input.toolInput || input.conversation_id || input.cursor_version))
    return 'grok.cjs';
  // Codex plugin hooks set both PLUGIN_ROOT and CLAUDE_PLUGIN_ROOT.
  if (process.env.PLUGIN_ROOT && !process.env.GROK_PLUGIN_ROOT) return 'codex.cjs';
  if (input && (input.turn_id || input.permission_mode === 'acceptEdits' || input.permission_mode === 'dontAsk'))
    return 'codex.cjs';
  return 'gate.cjs';
}

async function main() {
  const raw = (await readStdin()).replace(/^\uFEFF/, '').trim();
  if (!raw) return;
  let input = {};
  try { input = JSON.parse(raw); } catch { input = {}; }
  const script = path.join(__dirname, target(input));
  const result = spawnSync(process.execPath, [script], {
    input: raw,
    encoding: 'utf8',
    env: process.env,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.status == null ? 1 : result.status;
}

main().catch(e => {
  console.error(e.message);
  process.exitCode = 1;
});
