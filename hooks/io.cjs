'use strict';
// Shared stdin reader for command hooks. Hosts send one JSON object and then
// close stdin; a short timeout keeps a stuck pipe from hanging the agent.
function readStdin(timeoutMs = 1500) {
  return new Promise(resolve => {
    const chunks = [];
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.pause();
      if (typeof process.stdin.unref === 'function') process.stdin.unref();
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const timer = setTimeout(finish, timeoutMs);
    timer.unref();
    process.stdin.on('data', chunk => {
      if (settled) return;
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
      const text = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '').trim();
      if (text.startsWith('{') && text.endsWith('}')) {
        try {
          JSON.parse(text);
          finish();
        } catch {}
      }
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

function resolveCwd(input, extra = []) {
  const candidates = [];
  if (typeof input.cwd === 'string' && input.cwd.trim()) candidates.push(input.cwd.trim());
  if (typeof input.workspaceRoot === 'string' && input.workspaceRoot.trim()) candidates.push(input.workspaceRoot.trim());
  if (Array.isArray(input.workspace_roots)) {
    for (const item of input.workspace_roots) {
      if (typeof item === 'string' && item.trim()) candidates.push(item.trim());
    }
  }
  for (const item of extra) {
    if (typeof item === 'string' && item.trim()) candidates.push(item.trim());
  }
  const fs = require('node:fs');
  const path = require('node:path');
  for (const item of candidates) {
    const resolved = path.resolve(item);
    if (fs.existsSync(resolved)) return resolved;
  }
  return '';
}

module.exports = { readStdin, resolveCwd };
