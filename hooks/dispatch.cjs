'use strict';
// Route a default hooks/hooks.json invocation to the adapter that matches the
// live host. Grok Build 2.0.31 reads the root plugin.json first; that file has
// no hooks override, so Grok falls back to this Claude hook file.
const { readStdin } = require('./io.cjs');

function target(input) {
  if (process.env.GROK_HOOK_EVENT || process.env.GROK_PLUGIN_ROOT || process.env.CURSOR_PLUGIN_ROOT)
    return 'grok';
  if (input && (input.sessionId || input.toolInput || input.conversation_id || input.cursor_version))
    return 'grok';
  // Codex plugin hooks set both PLUGIN_ROOT and CLAUDE_PLUGIN_ROOT.
  if (process.env.PLUGIN_ROOT && !process.env.GROK_PLUGIN_ROOT) return 'codex';
  if (input && input.turn_id) return 'codex';
  return 'gate';
}

async function main() {
  const raw = (await readStdin()).replace(/^\uFEFF/, '').trim();
  if (!raw) return;
  const input = JSON.parse(raw);
  const route = target(input);
  if (route === 'grok') await require('./grok.cjs').runGrok(input);
  else if (route === 'codex') await require('./codex.cjs').runCodex(input);
  else await require('./gate.cjs').runGate(input);
}

if (require.main === module) {
  main().catch(e => {
    console.error(e.message);
    process.exitCode = 1;
  });
}

module.exports = { target };
