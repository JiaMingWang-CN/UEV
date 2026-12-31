'use strict';
// Read the host's existing records. Never launch/resume a session or persist excerpts.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { fileURLToPath } = require('node:url');
const zlib = require('node:zlib');
const limit = 64 * 1024 * 1024;
const HOSTS = ['claude', 'agy', 'dsh', 'grok', 'codex'];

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

function recordedWorkspace(obj) {
  if (!obj || typeof obj !== 'object') return '';
  const roots = Array.isArray(obj.workspace_roots) ? obj.workspace_roots : [];
  if (roots.length > 1) return '__MULTI__';
  const values = [
    roots[0],
    obj.cwd,
    obj.info?.cwd,
    obj.workspaceRoot,
    obj.workspace_root,
    obj.workspacePath,
    obj.projectRoot,
  ];
  const paths = values.filter(v => typeof v === 'string' && v.trim()).map(v => v.trim());
  return paths.slice(1).some(p => !same(paths[0], p)) ? '__MULTI__' : paths[0] || '';
}

function hasSlugCollision(root, targetSlug) {
  const resolved = real(root);
  const slug = targetSlug || projectSlug(resolved);
  let current = resolved;
  const tail = [];
  while (true) {
    const parent = path.dirname(current);
    if (parent === current) break;
    const name = path.basename(current);
    const nameSlug = slugOf(name);
    try {
      for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
        if (entry.name === name) continue;
        if (slugOf(entry.name) !== nameSlug) continue;
        const candidate = path.join(parent, entry.name, ...tail);
        if (!fs.existsSync(candidate)) continue;
        if (!same(resolved, candidate) && slugsOf(candidate).includes(slug)) return true;
      }
    } catch {}
    tail.unshift(name);
    current = parent;
  }
  return false;
}

function slugDirOfTranscript(file) {
  const parts = path.resolve(file).split(path.sep);
  const idx = parts.lastIndexOf('agent-transcripts');
  if (idx <= 0) return '';
  return parts.slice(0, idx).join(path.sep);
}

// Validate that an Agents Window transcript belongs to root. Explicit workspace
// metadata must match; without it, refuse to read when another real directory
// normalizes to the same project slug.
function grokTranscriptAllowed(file, slugDir, root, rows) {
  const dir = path.dirname(file);
  const baseSlugDir = slugDir || slugDirOfTranscript(file);
  const recorded = [];
  const collect = value => { if (value) recorded.push(value); };

  for (const metaFile of [
    path.join(dir, 'summary.json'),
    path.join(dir, 'meta.json'),
    baseSlugDir && path.join(baseSlugDir, 'workspace.json'),
  ].filter(Boolean)) {
    const data = readJson(metaFile);
    if (data) collect(recordedWorkspace(data));
  }
  if (baseSlugDir) {
    const cwdFile = path.join(baseSlugDir, '.cwd');
    if (fs.existsSync(cwdFile)) {
      try {
        const text = fs.readFileSync(cwdFile, 'utf8').trim();
        if (text) collect(text);
      } catch {}
    }
  }
  if (Array.isArray(rows)) {
    for (const row of rows) collect(recordedWorkspace(row));
  }
  if (recorded.length) {
    for (const value of recorded) {
      if (value === '__MULTI__' || !same(root, value)) return { ok: false, reason: 'mismatch' };
    }
    return { ok: true };
  }
  if (baseSlugDir && hasSlugCollision(root, path.basename(baseSlugDir))) {
    return { ok: false, reason: 'collision' };
  }
  return { ok: true };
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
        if (!encoded.has(group) && !same(root, cwd)) continue;
        // A matching directory name cannot override conflicting workspace evidence.
        try {
          const info = fs.lstatSync(marker, { throwIfNoEntry: false });
          if (info && (!info.isFile() || !same(root, fs.readFileSync(marker, 'utf8').trim()))) {
            missing.push(marker);
            continue;
          }
        } catch { missing.push(marker); continue; }
        for (const session of fs.readdirSync(groupDir)) {
          const dir = path.join(groupDir, session);
          if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
          const summaryFile = path.join(dir, 'summary.json');
          const summary = readJson(summaryFile);
          if (!summary && fs.existsSync(summaryFile)) { missing.push(summaryFile); continue; }
          const workspace = recordedWorkspace(summary);
          if (workspace && !same(root, workspace)) continue;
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
        const slugDir = path.join(store, name);
        const transcripts = path.join(slugDir, 'agent-transcripts');
        if (!fs.existsSync(transcripts)) continue;
        walkFiles(transcripts, file => {
          if (!file.endsWith('.jsonl')) return;
          if (file.split(path.sep).includes('subagents')) return;
          const check = grokTranscriptAllowed(file, slugDir, root, null);
          if (!check.ok && check.reason === 'mismatch') return;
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

function discover(host, root, home, skipped) {
  if (host !== 'agy') {
    try { return filesFor(host, root, home, undefined, skipped); }
    catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  }
  return ['antigravity', 'antigravity-cli'].flatMap(store => {
    if (!fs.existsSync(path.join(home, '.gemini', store, 'conversation_summaries.db'))) return [];
    try { return filesFor(host, root, home, store, skipped); }
    catch (e) {
      if (e.code === 'ERR_UNKNOWN_BUILTIN_MODULE') throw e;
      skipped.push(store);
      return [];
    }
  });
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

function codexInput(content) {
  // Legacy rollouts can wrap runtime context as separate user text blocks.
  const parts = Array.isArray(content) ? content.map(item => textOf([item])) : [textOf(content)];
  return parts.map(part => part.trim()).filter(part =>
    part && !/^(?:# AGENTS\.md instructions\b|<(?:environment_context|turn_aborted|permissions_instructions|collaboration_mode|app-context|system-reminder|subagent_notification|skill|skills_instructions)\b)/i.test(part)
  ).join(' ');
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
      const ws = recordedWorkspace(row);
      if (ws && (ws === '__MULTI__' || !same(root, ws))) return;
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
        content = role === 'user' ? codexInput(payload.content) : payload.content;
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
  const terms = [...new Set([].concat(query).map(s => s?.trim().toLowerCase()).filter(Boolean))];
  if (!HOSTS.includes(host) || !target || !terms.length)
    throw Error('Usage: node recall.cjs <claude|agy|dsh|grok|codex> <project-dir> <keyword> [keyword ...]');
  const root = real(target);
  const missing = [];
  const files = discover(host, root, home, missing).sort((a, b) => b.time - a.time);
  const sessions = new Map();
  let skipped = missing.length;
  const rank = (a, b) => b.score - a.score || b.time - a.time || b.line - a.line;
  for (const { file, size, time } of files) {
    try {
      if (size > limit) { skipped++; continue; }
      const bytes = fs.readFileSync(file);
      const lines = decodeLog(host, file, bytes).toString('utf8').trim().split('\n');
      if (host === 'dsh') {
        const header = JSON.parse(lines[0]);
        if (header.type !== 'session' || !same(root, header.cwd) || header.delegationDepth || header.origin === 'subagent') continue;
      }
      if (host === 'codex' && !codexMeta(lines, root)) continue;
      const parsed = host === 'grok' && path.basename(file) !== 'updates.jsonl'
        ? lines.map(line => { if (!line) return null; try { return JSON.parse(line); } catch { return null; } })
        : null;
      if (parsed) {
        const allowed = grokTranscriptAllowed(file, slugDirOfTranscript(file), root, parsed.filter(Boolean));
        if (!allowed.ok) {
          if (allowed.reason === 'collision') skipped++;
          continue;
        }
      }
      // The same AGY conversation can be mirrored in both stores.
      const session = host === 'agy' ? path.basename(path.resolve(file, '../../..')) : file;
      const hits = sessions.get(session) ?? [];
      sessions.set(session, hits);
      const seenCodex = host === 'codex' ? new Set() : null;
      for (let i = lines.length - 1; i >= 0; --i) {
        if (hits.length === 3 && hits[2].score === terms.length) break;
        if (!lines[i]) continue;
        let row;
        if (parsed) row = parsed[i];
        else {
          try { row = JSON.parse(lines[i]); } catch { continue; }
        }
        if (!row) continue;
        const msg = message(host, row, root);
        if (!msg) continue;
        if (seenCodex) {
          const key = msg.role + '\n' + msg.text;
          if (seenCodex.has(key)) continue;
          seenCodex.add(key);
        }
        const text = msg.text.toLowerCase();
        const positions = terms.map(term => text.indexOf(term)).filter(at => at >= 0);
        if (!positions.length) continue;
        const at = Math.min(...positions);
        const step = row.step_index ?? i;
        const excerpt = msg.text.slice(Math.max(0, at - 160), at + 320);
        if (hits.some(h => h.step === step && h.role === msg.role && h.excerpt === excerpt)) continue;
        hits.push({ file, line: i + 1, role: msg.role, excerpt, step, score: positions.length, time });
        hits.sort(rank);
        if (hits.length > 3) hits.pop();
      }
    } catch { skipped++; }
  }
  const matches = [...sessions.values()].flat().sort(rank).slice(0, 12)
    .map(({ file, line, role, excerpt }) => ({ file, line, role, excerpt }));
  return { root, skipped, matches };
}

module.exports = { recall, filesFor, discover, same, message, limit, HOSTS, decodeLog, grokHome, codexHome, grokTranscriptAllowed, slugDirOfTranscript };
if (require.main === module) {
  const [, , host, target, ...query] = process.argv;
  try { console.log(JSON.stringify(recall(host, target, query), null, 2)); }
  catch (e) { console.error('History unavailable: ' + e.message); process.exitCode = 1; }
}
