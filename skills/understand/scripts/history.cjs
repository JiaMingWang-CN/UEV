'use strict';
// Manual history mining only. A read never advances progress.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const check = require('../../verify/scripts/check.cjs');
const { filesFor, same, message, limit, HOSTS, decodeLog } = require('../../execute/scripts/recall.cjs');

function sessionKey(host, file) {
  if (host === 'claude') return path.basename(file, '.jsonl');
  if (host === 'dsh') return path.basename(path.dirname(file));
  if (host === 'agy') return path.basename(path.resolve(file, '../../..'));
  if (host === 'grok') {
    if (path.basename(file) === 'updates.jsonl') return path.basename(path.dirname(file));
    return path.basename(file, '.jsonl');
  }
  if (host === 'codex') {
    const base = path.basename(file).replace(/\.zst$/, '').replace(/\.jsonl$/, '');
    const match = /^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-(.+)$/.exec(base);
    return match ? match[1].replace(/_.*$/, '') : base;
  }
  return path.basename(file);
}

function grokInputs(file, root) {
  const dir = path.dirname(file);
  if (path.basename(file) === 'updates.jsonl') {
    const summary = (() => {
      try { return JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8')); }
      catch { return null; }
    })();
    if (summary?.info?.cwd && !same(root, summary.info.cwd)) return [];
    const kind = summary?.session_kind;
    if (kind === 'subagent' || kind === 'subagent_fork' || kind === 'subagent_resume') return [];
  }
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const result = [];
  const chunks = new Map();
  function flush(id) {
    const item = chunks.get(id);
    if (!item) return;
    chunks.delete(id);
    if (item.text.trim()) result.push({ id, time: item.time, text: item.text.trim() });
  }
  for (const row of rows) {
    if (row.role === 'user') {
      const msg = message('grok', row, root);
      if (msg?.role === 'user') result.push({ id: result.length, time: undefined, text: msg.text });
      continue;
    }
    const update = row?.params?.update || row?.update;
    if (update?.sessionUpdate !== 'user_message_chunk') continue;
    const meta = row?.params?._meta || {};
    if (meta.hideFromScrollback || meta.hostTurn) continue;
    const id = meta.promptIndex ?? meta.eventId ?? result.length + chunks.size;
    const text = typeof update.content === 'string' ? update.content
      : update.content?.text || '';
    const prev = chunks.get(id);
    chunks.set(id, { text: (prev?.text || '') + text, time: row.timestamp });
  }
  for (const id of [...chunks.keys()]) flush(id);
  return result;
}

function codexInputs(file, root) {
  const raw = decodeLog('codex', file, fs.readFileSync(file));
  const rows = raw.toString('utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  let meta;
  for (const row of rows) {
    if (row.type !== 'session_meta') continue;
    meta = row.payload || row;
    break;
  }
  if (!meta || !same(root, meta.cwd) || meta.thread_source === 'subagent' || meta.parent_thread_id) return [];
  if (meta.source && typeof meta.source === 'object' && meta.source.subagent) return [];
  const paginated = meta.history_mode === 'paginated';
  const result = [];
  const seen = new Set();
  function add(id, time, text) {
    if (!text || !String(text).trim()) return;
    const key = String(id) + '\n' + String(text).trim();
    if (seen.has(key)) return;
    seen.add(key);
    result.push({ id, time, text: String(text).trim() });
  }
  for (const row of rows) {
    const payload = row.payload || {};
    if (paginated) {
      if (row.type === 'event_msg' && payload.type === 'item_completed' && payload.item?.type === 'UserMessage') {
        const msg = message('codex', row, root);
        if (msg?.role === 'user') add(payload.item.id || row.ordinal || result.length, row.timestamp, msg.text);
      }
      continue;
    }
    if (row.type === 'response_item' && payload.type === 'message' && payload.role === 'user') {
      const msg = message('codex', row, root);
      if (msg?.role === 'user') add(payload.id || row.ordinal || result.length, row.timestamp, msg.text);
    }
  }
  return result;
}

function inputs(host, file, root) {
  if (host === 'grok') return grokInputs(file, root);
  if (host === 'codex') return codexInputs(file, root);
  const bytes = fs.readFileSync(file);
  const raw = host === 'dsh' ? decodeLog(host, file, bytes) : bytes;
  const rows = raw.toString('utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const result = [];
  function add(row, id, time) {
    const msg = message(host, row, root);
    if (msg?.role !== 'user') return;
    if (!Number.isSafeInteger(id) && !(typeof id === 'string' && id)) throw Error('Missing input ID');
    result.push({ id, time, text: msg.text });
  }
  if (host === 'claude') {
    const session = path.basename(file, '.jsonl');
    for (const r of rows) {
      if (r.sessionId !== session || r.type !== 'user' || r.toolUseResult ||
          (r.turnOrigin ?? r.origin?.kind) !== 'human') continue;
      add(r, r.uuid, r.timestamp);
    }
  } else if (host === 'agy') {
    for (const r of rows) {
      if (r.type !== 'USER_INPUT' || r.source !== 'USER_EXPLICIT' || r.status !== 'DONE') continue;
      // Never pass surrounding runtime context through as user text.
      if (!/<USER_REQUEST>[\s\S]*?<\/USER_REQUEST>/.test(r.content)) throw Error('Unknown AGY request format');
      add(r, r.step_index, r.created_at);
    }
  } else {
    const header = rows.shift();
    if (header?.type !== 'session' || header.id !== path.basename(path.dirname(file)) ||
        !same(root, header.cwd) || header.parentSession || header.delegationDepth || header.origin === 'subagent') return [];
    let turn, pending = [];
    for (const r of rows) {
      if (r.type === 'turn/start') {
        turn = r.data.turn;
        pending = [];
      } else if (turn != null && r.type === 'user/message' && r.data.source?.kind === 'user') {
        pending.push(r);
      } else if (r.type === 'turn/end') {
        if (turn != null && turn === r.data.turn && r.data.reason?.kind === 'completed') {
          for (const input of pending) add(input, input.data.id ?? input.seq, input.time);
        }
        turn = undefined;
      }
    }
  }
  return result;
}

function discover(host, root, home, skipped) {
  if (host !== 'agy') {
    try {
      const found = filesFor(host, root, home, undefined, skipped);
      const alias = root.startsWith('/private/var/') ? '/var/' + root.slice('/private/var/'.length)
        : root.startsWith('/var/') ? '/private/var/' + root.slice('/var/'.length) : '';
      if (!alias) return found;
      const extra = filesFor(host, alias, home, undefined, skipped);
      const seen = new Set(found.map(item => item.file));
      return found.concat(extra.filter(item => !seen.has(item.file)));
    }
    catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  }
  return ['antigravity', 'antigravity-cli'].flatMap(store => {
    if (!fs.existsSync(path.join(home, '.gemini', store, 'conversation_summaries.db'))) return [];
    return filesFor(host, root, home, store, skipped);
  });
}

// The token binds the exact ordered inputs delivered to the model. A later
// append stays pending. A rewrite inside the batch invalidates confirmation.
function history(action, host, session, token, cwd = process.cwd(), home = os.homedir()) {
  if (!HOSTS.includes(host) ||
      !(action === 'read' && !token || action === 'ack' && session && token))
    throw Error('Usage: history.cjs read HOST [SESSION] | ack HOST SESSION TOKEN');
  const root = check.project(cwd)?.dir ?? fs.realpathSync(cwd);
  const skipped = [], batches = [], sessions = new Map();
  let budget = 16000, more = false;
  for (const { file, size } of discover(host, root, home, skipped)) {
    const key = sessionKey(host, file);
    if (session && key !== session) continue;
    try {
      if (size > limit) throw Error('Oversized log');
      const rows = inputs(host, file, root);
      if (!sessions.has(key)) sessions.set(key, new Map());
      for (const row of rows) {
        // A set survives truncation, branch changes and edits at an old index.
        const hash = check.digest(JSON.stringify([row.id, row.text]));
        sessions.get(key).set(hash, row);
      }
    } catch { skipped.push(file); }
  }
  for (const [key, rows] of sessions) {
    const file = path.join(check.home, 'history', check.digest(root), host, check.digest(key) + '.json');
    const seen = new Set(check.read(file) ?? []);
    const fresh = [...rows.keys()].filter(hash => !seen.has(hash));
    if (!fresh.length) continue;
    let count = 0;
    if (action === 'ack') {
      count = Number(token.split('.')[0]);
      if (!Number.isInteger(count) || count < 1 || count > 25) throw Error('Invalid batch size');
    } else {
      // Bound the whole response, keeping a long prompt intact if it is first.
      for (const hash of fresh) {
        const cost = JSON.stringify(rows.get(hash)).length + 200;
        if (count === 25 || (cost > budget && (count || batches.length))) break;
        budget -= cost;
        count++;
      }
      if (count < fresh.length) more = true;
      if (!count) break;
    }
    const batch = fresh.slice(0, count);
    const receipt = batch.length + '.' + check.digest(JSON.stringify([root, host, key, batch]));
    if (action === 'ack') {
      if (token !== receipt || !batch.length) throw Error('History changed. Read again.');
      check.write(file, [...seen, ...batch]);
      return { acknowledged: batch.length };
    }
    batches.push({ session: key, token: receipt, remaining: fresh.length - count, inputs: batch.map(h => rows.get(h)) });
  }
  if (action === 'ack') throw Error('Batch unavailable or already acknowledged. Read again.');
  return { batches, more, skipped: skipped.length };
}

module.exports = { history };
if (require.main === module) {
  const [action, host, session, token] = process.argv.slice(2);
  try { console.log(JSON.stringify(history(action, host, session, token))); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
