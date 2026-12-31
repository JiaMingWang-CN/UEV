'use strict';
// Read the host's existing records. Never launch/resume a session or persist excerpts.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { fileURLToPath } = require('node:url');
const zlib = require('node:zlib');
const limit = 64 * 1024 * 1024;
function real(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}
const same = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || !path.isAbsolute(b)) return false;
  return path.relative(real(a), real(b)) === '';
};
function slugOf(root) {
  return root.replace(/[^a-zA-Z0-9]/g, '-');
}
function macosAlias(p) {
  if (p.startsWith('/private/var/')) return '/var/' + p.slice('/private/var/'.length);
  if (p.startsWith('/var/')) return '/private/var/' + p.slice('/var/'.length);
  return '';
}
function slugsOf(root) {
  const resolved = real(root);
  const alias = macosAlias(resolved) || macosAlias(root);
  return [...new Set([
    slugOf(root), slugOf(resolved), alias && slugOf(alias),
    slugOf(root).replace(/^-/, ''), slugOf(resolved).replace(/^-/, ''), alias && slugOf(alias).replace(/^-/, ''),
  ].filter(Boolean))];
}
const HOSTS = ['claude', 'agy', 'dsh', 'grok', 'codex'];

function grokHome(home) {
  const realHome = os.userInfo().homedir;
  if (home === realHome && process.env.GROK_HOME && path.isAbsolute(process.env.GROK_HOME))
    return process.env.GROK_HOME;
  return path.join(home, '.grok');
}

function codexHome(home) {
  const realHome = os.userInfo().homedir;
  if (home === realHome && process.env.CODEX_HOME && path.isAbsolute(process.env.CODEX_HOME))
    return process.env.CODEX_HOME;
  return path.join(home, '.codex');
}

function projectSlug(root) {
  return root.replace(/[^a-zA-Z0-9]/g, '-').replace(/^-/, '');
}

function grokGroupName(root) {
  return encodeURIComponent(root);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return null; }
}

function walkFiles(dir, visit) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, visit);
    else if (entry.isFile()) visit(full);
  }
}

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
  function addAbs(file) {
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info?.isFile()) {
      missing.push(file);
      return;
    }
    files.push({ file, time: info.mtimeMs, size: info.size });
  }
  if (host === 'claude') {
    const base = path.join(home, '.claude', 'projects');
    for (const slug of slugsOf(root)) {
      const dir = path.join(base, slug);
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir)) {
        if (name.endsWith('.jsonl')) add(base, slug, name);
      }
    }
  } else if (host === 'dsh') {
    if (!zlib.zstdDecompressSync) throw Error('DSH recall needs Node with native zstd support');
    const base = path.join(home, '.dsh', 'sessions');
    for (const slug of slugsOf(root)) {
      const key = '--' + slug.replace(/-+/g, '-').replace(/^-|-$/g, '') + '--';
      const dir = path.join(base, key);
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir)) {
        if (name.startsWith('session-')) add(base, key, name, 'session.v4.jsonl.zstd');
      }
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
  } else if (host === 'grok') {
    const sessions = path.join(grokHome(home), 'sessions');
    if (fs.existsSync(sessions)) {
        const encoded = new Set([grokGroupName(root), grokGroupName(real(root)), macosAlias(real(root)) && grokGroupName(macosAlias(real(root)))].filter(Boolean));
        for (const group of fs.readdirSync(sessions)) {
          const groupDir = path.join(sessions, group);
          if (!fs.lstatSync(groupDir, { throwIfNoEntry: false })?.isDirectory()) continue;
          let cwd = '';
          try { cwd = decodeURIComponent(group); } catch { cwd = ''; }
          const marker = path.join(groupDir, '.cwd');
          if (fs.existsSync(marker)) {
            try { cwd = fs.readFileSync(marker, 'utf8').trim() || cwd; } catch {}
          }
          if (!encoded.has(group) && !same(root, cwd)) continue;
        for (const session of fs.readdirSync(groupDir)) {
          const dir = path.join(groupDir, session);
          if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
          const summary = readJson(path.join(dir, 'summary.json'));
          if (summary?.info?.cwd && !same(root, summary.info.cwd)) continue;
          const kind = summary?.session_kind;
          if (kind === 'subagent' || kind === 'subagent_fork' || kind === 'subagent_resume') continue;
          if (fs.existsSync(path.join(dir, 'updates.jsonl'))) addAbs(path.join(dir, 'updates.jsonl'));
        }
      }
    }
    const slugs = new Set([...slugsOf(root), projectSlug(root), projectSlug(real(root))]);
    const stores = [
      path.join(home, '.cursor', 'projects'),
      path.join(grokHome(home), 'agent-host', 'projects'),
      path.join(grokHome(home), 'agent-host-daemon', 'projects'),
    ];
    for (const store of stores) {
      if (!fs.existsSync(store)) continue;
      for (const name of slugs) {
        const transcripts = path.join(store, name, 'agent-transcripts');
        if (!fs.existsSync(transcripts)) continue;
        walkFiles(transcripts, file => {
          if (!file.endsWith('.jsonl')) return;
          if (file.split(path.sep).includes('subagents')) return;
          addAbs(file);
        });
      }
    }
  } else if (host === 'codex') {
    const base = path.join(codexHome(home), 'sessions');
    if (fs.existsSync(base)) {
      walkFiles(base, file => {
        const name = path.basename(file);
        if (!/^rollout-.+\.jsonl(\.zst)?$/.test(name)) return;
        addAbs(file);
      });
    }
  } else throw Error('Expected claude, dsh, agy, grok or codex');
  const seen = new Set();
  return files.filter(item => {
    const key = real(item.file);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => b.time - a.time);
}

function textOf(content) {
  if (Array.isArray(content)) {
    return content.filter(x => x && (x.type === 'text' || x.type === 'input_text' || x.type === 'output_text' || x.type === 'Text'))
      .map(x => x.text).filter(Boolean).join(' ');
  }
  return typeof content === 'string' ? content : '';
}

function grokUpdate(row) {
  return row?.params?.update || row?.update || row;
}

function grokText(update) {
  const content = update?.content;
  if (typeof content === 'string') return content;
  if (content && typeof content.text === 'string') return content.text;
  if (Array.isArray(content)) return textOf(content);
  return '';
}

function cursorUserText(text) {
  const match = /<user_query>([\s\S]*?)<\/user_query>/.exec(text);
  return match ? match[1].trim() : '';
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
  } else if (host === 'dsh') {
    if (row.type === 'user/message' && row.data?.source?.kind === 'user') {
      role = 'user';
      content = row.data.content;
    } else if (row.type === 'assistant/message') {
      role = 'assistant';
      content = row.data?.message?.content;
    }
  } else if (host === 'grok') {
    if (row.role === 'user' || row.role === 'assistant') {
      role = row.role;
      const raw = textOf(row.message?.content);
      content = role === 'user' ? cursorUserText(raw) : raw;
    } else {
      const update = grokUpdate(row);
      const kind = update?.sessionUpdate;
      if (kind === 'user_message_chunk') {
        const meta = row?.params?._meta || row?._meta || {};
        if (meta.hideFromScrollback || meta.hostTurn) return;
        role = 'user';
        content = grokText(update);
      } else if (kind === 'agent_message_chunk') {
        role = 'assistant';
        content = grokText(update);
      }
    }
  } else if (host === 'codex') {
    if (row.type === 'session_meta' || row.type === 'turn_context') return;
    const payload = row.payload || row;
    if (row.type === 'response_item' && payload.type === 'message') {
      if (payload.role === 'user' || payload.role === 'assistant') {
        role = payload.role;
        content = payload.content;
      }
    } else if (row.type === 'event_msg' && payload.type === 'item_completed') {
      const item = payload.item || {};
      if (item.type === 'UserMessage') {
        role = 'user';
        content = item.content || item.text;
      } else if (item.type === 'AgentMessage') {
        role = 'assistant';
        content = item.content || item.text;
      }
    } else if (row.type === 'event_msg' && payload.type === 'user_message') {
      role = 'user';
      content = payload.message || payload.text;
    } else if (row.type === 'event_msg' && payload.type === 'agent_message') {
      role = 'assistant';
      content = payload.message || payload.text;
    }
  }
  if (role !== 'user' && role !== 'assistant') return;
  if (Array.isArray(content)) content = textOf(content);
  if (typeof content === 'string' && content.trim()) return { role, text: content.trim() };
}

function decodeLog(host, file, bytes) {
  if (host === 'dsh' || file.endsWith('.zst') || file.endsWith('.zstd')) {
    if (!zlib.zstdDecompressSync) throw Error('This history store needs Node with native zstd support');
    return zlib.zstdDecompressSync(bytes, { maxOutputLength: limit });
  }
  return bytes;
}

function codexMeta(lines, root) {
  for (const line of lines) {
    if (!line) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (row.type !== 'session_meta') continue;
    const payload = row.payload || row;
    if (!same(root, payload.cwd)) return null;
    const source = payload.source;
    if (payload.thread_source === 'subagent' || payload.parent_thread_id) return null;
    if (source && typeof source === 'object' && source.subagent) return null;
    return payload;
  }
  return null;
}

function recall(host, target, query, home = os.homedir()) {
  if (!HOSTS.includes(host) || !target || !query?.trim())
    throw Error('Usage: node recall.cjs <claude|agy|dsh|grok|codex> <project-dir> <literal-topic>');
  const root = real(target);
  const files = filesFor(host, root, home);
  const matches = [];
  let skipped = 0;
  for (const { file, size } of files) {
    if (matches.length >= 12) break;
    try {
      if (size > limit) { skipped++; continue; }
      const bytes = fs.readFileSync(file);
      const lines = decodeLog(host, file, bytes).toString('utf8').trim().split('\n');
      if (host === 'dsh') {
        const header = JSON.parse(lines[0]);
        if (header.type !== 'session' || !same(root, header.cwd) || header.delegationDepth || header.origin === 'subagent') continue;
      }
      if (host === 'codex' && !codexMeta(lines, root)) continue;
      let found = 0;
      const seen = new Set();
      for (let i = lines.length - 1; i >= 0 && found < 3 && matches.length < 12; --i) {
        if (!lines[i]) continue;
        let row;
        try { row = JSON.parse(lines[i]); } catch { continue; }
        const msg = message(host, row, root);
        if (!msg) continue;
        const key = msg.role + '\n' + msg.text;
        if (host === 'codex') {
          if (seen.has(key)) continue;
          seen.add(key);
        }
        const at = msg.text.toLowerCase().indexOf(query.toLowerCase());
        if (at < 0) continue;
        matches.push({ file, line: i + 1, role: msg.role, excerpt: msg.text.slice(Math.max(0, at - 160), at + 320) });
        found++;
      }
    } catch { skipped++; }
  }
  return { root, skipped, matches };
}

module.exports = { recall, filesFor, same, message, limit, HOSTS, decodeLog, grokHome, codexHome };
if (require.main === module) {
  const [, , host, target, query] = process.argv;
  try { console.log(JSON.stringify(recall(host, target, query), null, 2)); }
  catch (e) { console.error('History unavailable: ' + e.message); process.exitCode = 1; }
}
