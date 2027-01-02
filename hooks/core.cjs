'use strict';
// Host-neutral turn state and verification logic shared by the Claude Code,
// Antigravity, DeepSeek Harness, Grok Build and Codex adapters.
const fs = require('node:fs');
const path = require('node:path');
const check = require('../skills/verify/scripts/check.cjs');
const memory = require('../skills/understand/scripts/memory.cjs');
const cli = path.resolve(__dirname, '../skills/verify/scripts/check.cjs');
const defaultsPath = path.resolve(__dirname, '../skills/understand/references/defaults.md');

function defaults() {
  return fs.readFileSync(defaultsPath, 'utf8').trim();
}

// The one workflow summary every adapter injects. Hosts differ only in skill prefix and checker entry.
function usage({ prefix = '', verification = 'After changes run node <checker> run for registered checks, otherwise run -- <test runner with flat TAP output>.' } = {}) {
  return `Use the ${prefix}execute skill for delivery and the ${prefix}verify skill to check changes before handover. Run ${prefix}understand, ${prefix}acceptance and ${prefix}simplify only when the user explicitly invokes them. Keep discussions read-only. ${verification}`;
}

function projectContext(cwd) {
  let hint = '';
  if (cwd) {
    try {
      const root = check.project(cwd)?.dir || cwd;
      if (fs.lstatSync(path.join(root, '.uev', 'control.mjs'), { throwIfNoEntry: false })?.isFile()) {
        hint = '\n\nThis project has an acceptance runner. When verifying changes, run node .uev/control.mjs list from the project root, then node .uev/control.mjs run for affected journeys before handover. Reuse these checks instead of writing a one-off replacement.';
      }
    } catch {
      // An inaccessible project must not prevent startup.
    }
  }
  return hint + memory.context(cwd);
}

function turnFile(sessionId, cwd) {
  return path.join(check.home, 'turns', check.digest(sessionId || cwd || 'default') + '.json');
}

function bindingDigest(p) {
  return check.digest(JSON.stringify(check.read(p.binding)));
}

// Snapshot one project; { dir: undefined } for a non-git directory.
function capture(cwd) {
  if (!cwd) return { dir: undefined, base: null, policy: null };
  const p = check.project(cwd);
  if (!p) return { dir: undefined, base: null, policy: null };
  return { dir: p.dir, base: check.snapshot(p, true), policy: bindingDigest(p) };
}

// Start a turn record with the current worktree as its baseline.
function newTurn(cwd, extra = {}) {
  const current = capture(cwd);
  const data = {
    cwd,
    dir: current.dir,
    start: Date.now(),
    blocks: 0,
    continuing: false,
    lastUserInput: '',
    base: current.base,
    policy: current.policy,
    ...extra,
  };
  if (current.dir) data.projects = { [current.dir]: { base: current.base, policy: current.policy } };
  return data;
}

// Add the project at cwd when the session moved to another repository during
// the turn. Returns whether the record changed.
function trackProject(data, cwd) {
  if (!cwd) return false;
  let current;
  try {
    current = capture(cwd);
  } catch {
    return false;
  }
  if (!current.dir) return false;
  if (!data.projects || typeof data.projects !== 'object') {
    data.projects = {};
    if (data.dir && data.base) data.projects[data.dir] = { base: data.base, policy: data.policy };
  }
  if (data.projects[current.dir]) return false;
  data.projects[current.dir] = { base: current.base, policy: current.policy };
  if (!data.dir) {
    data.dir = current.dir;
    data.base = current.base;
    data.policy = current.policy;
  }
  return true;
}

function entriesOf(data) {
  if (data.projects && typeof data.projects === 'object' && Object.keys(data.projects).length) {
    return Object.entries(data.projects)
      .filter(([, record]) => record && record.base)
      .map(([dir, record]) => ({ dir, base: record.base, policy: record.policy }));
  }
  if (data.dir) return [{ dir: data.dir, base: data.base || { head: '', files: {} }, policy: data.policy }];
  return [];
}

/**
 * Decide whether a turn may end.
 * @param {string} file turn record path
 * @param {{runBound?: (p: object, argv: string[]) => unknown | Promise<unknown>, missingNotice?: string, maxBlocks?: number}} options
 * @returns {Promise<{action: 'allow'|'block', notice?: string, reason?: string, warning?: string}>}
 */
async function finishTurn(file, options = {}) {
  const { runBound, missingNotice = '', maxBlocks = 2 } = options;
  const data = check.read(file);
  if (!data) return { action: 'allow', notice: missingNotice || undefined };
  const finish = result => {
    try { fs.rmSync(file, { force: true }); } catch {}
    return result;
  };
  const entries = entriesOf(data);
  if (entries.length === 0) {
    // The directory was not a repository when the turn began; it may have been
    // initialized during the turn, which the original single-project logic caught.
    const target = data.dir || data.cwd;
    const p = target && fs.existsSync(target) ? check.project(target) : null;
    if (!p) return finish({ action: 'allow' });
    entries.push({ dir: p.dir, base: data.base || { head: '', files: {} }, policy: data.policy });
  }

  const reasons = [];
  let repeatedFailures = 0;
  function reportFailure(dir, snap, failure, caution) {
    data.failures ??= {};
    const key = snap.id + ':' + failure.kind;
    if (data.failures[dir] === key) repeatedFailures++;
    data.failures[dir] = key;
    reasons.push(caution + failure.message + ' 修复原因后再验收。无法继续时直接报告失败或阻塞及未验证范围，不要重复执行同一检查。');
  }
  const notices = [];
  const reviews = [];

  for (const entry of entries) {
    const p = fs.existsSync(entry.dir) ? check.project(entry.dir) : null;
    if (!p || p.dir !== entry.dir) {
      reasons.push('原工作树不可用。');
      continue;
    }
    const scan = check.snapshot(p, true);
    const base = entry.base || { head: '', files: {} };
    if (base.id === scan.id) continue;
    const names = check.changed(p, base, scan);
    if (entry.policy && entry.policy !== bindingDigest(p)) {
      reviews.push(p.dir + '：UEV 待复核。本轮更改了验收基线，不能据此证明原目标已达成。');
      continue;
    }
    if (names.length && names.every(memory.isTopicPath)) continue;
    const saved = check.binding(p);
    const sensitive = names.some(check.sensitive);
    if (!saved && !sensitive && names.length && names.every(x => /\.(md|rst)$/i.test(x))) continue;
    const risk = sensitive && check.testRisk(p, base.head, names);
    const caution = risk ? risk + '，需人工复核。' : sensitive ? '工作树涉及测试或验收文件。' : '';
    const snap = scan.partial ? check.snapshot(p) : scan;
    let evidence = check.evidence(p, snap, data.start);
    if (!evidence) {
      const failure = check.failure(p, snap, data.start);
      if (failure) {
        reportFailure(p.dir, snap, failure, caution);
        continue;
      }
      if (!saved) {
        const previous = check.read(p.receipt);
        const stale = previous?.pass && previous.started >= data.start && previous.version !== snap.id;
        const hint = stale ? '本轮报告后工作树又有变化，旧结果已失效。' : '';
        const message = hint + '缺少当前版本的完整测试报告。工作树变化：' + check.changeSummary(names) +
          '。请核对归属。若仅有外部改动或仍在并发写入，说明未验证范围，勿反复重跑。否则运行 node ' +
          JSON.stringify(cli) + ' run -- <实际测试命令及平铺 TAP 参数>。不支持时报告原生检查结果和未验证范围。';
        if (stale) reportFailure(p.dir, snap, { kind: 'stale', message }, caution);
        else reasons.push(caution + message);
        continue;
      }
      // A host timeout or sandbox may prevent the checker from writing a receipt at all.
      if (data.failures?.[p.dir] === snap.id + ':blocked') {
        reportFailure(p.dir, snap, {kind:'blocked', message:'本轮当前版本的自动验收已受阻。'}, caution);
        continue;
      }
      try {
        if (typeof runBound !== 'function') throw Error('当前环境不能自动运行已登记的检查。');
        await runBound(p, saved.argv);
      } catch (e) {
        const failed = check.failure(p, snap, data.start);
        reportFailure(p.dir, snap, failed || { kind: 'blocked',
          message: '验收受阻：' + (e?.message || String(e)) }, caution);
        continue;
      }
      evidence = check.evidence(p, snap, data.start);
      if (!evidence) {
        reasons.push('运行过程中版本或登记信息变化，请重新核验。');
        continue;
      }
    }
    if (risk) {
      const why = evidence.replace('已登记检查通过', '已登记检查') + '。' + caution;
      data.warnedByRepo ??= {};
      if (data.warnedByRepo[p.dir] !== snap.id) {
        data.warnedByRepo[p.dir] = snap.id;
        reasons.push(why + ' 核对原需求与变更，恢复无理由削弱的覆盖。');
        continue;
      }
      reviews.push(p.dir + '：⚠️ UEV 待复核 · ' + snap.id.slice(0, 12) + '。' + why);
      continue;
    }
    notices.push('UEV ' + evidence + ' · ' + snap.id.slice(0, 12) + '。' + caution);
  }

  const review = reviews.join(' ');
  if (reasons.length) {
    const why = [...reasons, ...reviews].join(' ');
    if (repeatedFailures === reasons.length || (data.blocks || 0) >= maxBlocks) {
      const notice = 'UEV 未通过，终止自动重试。' + why;
      return finish({ action: 'allow', notice, terminated: true });
    }
    data.blocks = (data.blocks || 0) + 1;
    data.continuing = true;
    check.write(file, data);
    return {
      action: 'block',
      reason: 'UEV 未通过。' + why + ' 不要跳过或放宽检查。若用户要求暂停、条件不具备或已无法推进，请明确报告未验证和阻塞原因。',
    };
  }

  const notice = [...notices, review].filter(Boolean).join(' ') || undefined;
  return finish({ action: 'allow', notice, ...(review ? { warning: review } : {}) });
}

module.exports = { check, cli, defaults, usage, projectContext, memory, turnFile, bindingDigest, capture, newTurn, trackProject, finishTurn };
