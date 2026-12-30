'use strict';
// Read the host's existing records. Never launch/resume a session or persist excerpts.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { fileURLToPath } = require('node:url');
const zlib = require('node:zlib');
const limit = 64 * 1024 * 1024;
const same = (a, b) => typeof b === 'string' && path.isAbsolute(b) && path.relative(a, b) === '';

function filesFor(host, root, home, agyStore = 'antigravity-cli', missing = []) {
  const files = [];
  function add(base, ...parts) {
    const file = path.join(base, ...parts);
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info?.isFile() || !same(path.join(fs.realpathSync(base), ...parts), fs.realpathSync(file))) {
      missing.push(file);
      return;
    }
    files.push({ file, time: info.mtimeMs, size: info.size });
  }
  const slug = root.replace(/[^a-zA-Z0-9]/g, '-');
  if (host === 'claude') {
    const base = path.join(home, '.claude', 'projects');
    for (const name of fs.readdirSync(path.join(base, slug))) {
      if (name.endsWith('.jsonl')) add(base, slug, name);
    }
  } else if (host === 'dsh') {
    if (!zlib.zstdDecompressSync) throw Error('DSH recall needs Node with native zstd support');
    const base = path.join(home, '.dsh', 'sessions');
    const key = '--' + slug.replace(/-+/g, '-').replace(/^-|-$/g, '') + '--';
    for (const name of fs.readdirSync(path.join(base, key))) {
      if (name.startsWith('session-')) add(base, key, name, 'session.v4.jsonl.zstd');
    }
  } else if (host === 'agy') {
    const base = path.join(home, '.gemini', agyStore);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(base, 'conversation_summaries.db'), { readOnly: true });
    try {
      const rows = db.prepare('SELECT conversation_id, workspace_uris FROM conversation_summaries WHERE nesting_depth = 0').all();
      for (const row of rows) {
        if (!/^[\w-]+$/.test(row.conversation_id)) continue;
        let uris;
        try { uris = JSON.parse(row.workspace_uris); } catch { continue; }
        if (!Array.isArray(uris) || uris.length !== 1 || !uris[0]?.startsWith('file:')) continue;
        if (same(root, fileURLToPath(uris[0]))) add(base, 'brain', row.conversation_id, '.system_generated', 'logs', 'transcript.jsonl');
      }
    } finally { db.close(); }
  } else throw Error('Expected claude, dsh or agy');
  return files.sort((a, b) => b.time - a.time);
}

function message(host, row, root) {
  let role, content;
  if (host === 'agy') {
    if (row.source === 'USER_EXPLICIT' && row.type === 'USER_INPUT') {
      role = 'user';
      content = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(row.content)?.[1] ?? row.content;
    } else if (row.source === 'MODEL' && row.type === 'PLANNER_RESPONSE' && row.status !== 'STREAMING') {
      role = 'assistant';
      content = row.content;
    }
  } else if (host === 'claude') {
    if (row.isSidechain || row.isMeta || !same(root, row.cwd)) return;
    role = row.type;
    content = row.message?.content;
  } else if (row.type === 'user/message' && row.data?.source?.kind === 'user') {
    role = 'user';
    content = row.data.content;
  } else if (row.type === 'assistant/message') {
    role = 'assistant';
    content = row.data?.message?.content;
  }
  if (role !== 'user' && role !== 'assistant') return;
  if (Array.isArray(content)) content = content.filter(x => x.type === 'text').map(x => x.text).join(' ');
  if (typeof content === 'string' && content.trim()) return { role, text: content.trim() };
}

function recall(host, target, query, home = os.homedir()) {
  if (!target || !query?.trim()) throw Error('Usage: node recall.cjs <claude|agy|dsh> <project-dir> <literal-topic>');
  const root = fs.realpathSync(target);
  const files = filesFor(host, root, home);
  const matches = [];
  let skipped = 0;
  for (const { file, size } of files) {
    if (matches.length >= 12) break;
    try {
      if (size > limit) { skipped++; continue; }
      const bytes = fs.readFileSync(file);
      const lines = (host === 'dsh' ? zlib.zstdDecompressSync(bytes, { maxOutputLength: limit }) : bytes)
        .toString('utf8').trim().split('\n');
      if (host === 'dsh') {
        const header = JSON.parse(lines[0]);
        if (header.type !== 'session' || !same(root, header.cwd) || header.delegationDepth || header.origin === 'subagent') continue;
      }
      let found = 0;
      for (let i = lines.length - 1; i >= 0 && found < 3 && matches.length < 12; --i) {
        if (!lines[i]) continue;
        let row;
        try { row = JSON.parse(lines[i]); } catch { continue; }
        const msg = message(host, row, root);
        if (!msg) continue;
        const at = msg.text.toLowerCase().indexOf(query.toLowerCase());
        if (at < 0) continue;
        matches.push({ file, line: i + 1, role: msg.role, excerpt: msg.text.slice(Math.max(0, at - 160), at + 320) });
        found++;
      }
    } catch { skipped++; }
  }
  return { root, skipped, matches };
}

module.exports = { recall, filesFor, same, message, limit };
if (require.main === module) {
  const [, , host, target, query] = process.argv;
  try { console.log(JSON.stringify(recall(host, target, query), null, 2)); }
  catch (e) { console.error('History unavailable: ' + e.message); process.exitCode = 1; }
}
