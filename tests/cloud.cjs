'use strict';
// Cloud agent project-hook suite. Run directly, or via:
// node skills/verify/scripts/check.cjs run -- node --test --test-reporter=tap tests/cloud.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const installer = path.join(root, 'install.cjs');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'uev cloud '));
const state = path.join(base, 'state');
const env = {
  ...process.env,
  UEV_HOME: state,
  GIT_CONFIG_GLOBAL: path.join(base, 'unused-gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
};
for (const k of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'PLUGIN_ROOT', 'CLAUDE_PLUGIN_ROOT', 'CURSOR_PLUGIN_ROOT', 'GROK_PLUGIN_ROOT']) delete env[k];

function run(cmd, args, options = {}) {
  const childEnv = { ...(options.env || env) };
  // Allow nested `node --test` calls inside node:test suites.
  for (const key of Object.keys(childEnv)) if (key.startsWith('NODE_TEST_')) delete childEnv[key];
  const r = spawnSync(cmd, args, {
    cwd: options.cwd || base,
    env: childEnv,
    input: options.input,
    encoding: 'utf8',
    timeout: 30000,
  });
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim(), error: r.error };
}

function mustOk(cmd, args, options = {}) {
  const r = run(cmd, args, options);
  assert.equal(r.status, 0, (r.error && r.error.message || '') + '\n' + r.stderr + '\n' + r.stdout);
  return r.stdout;
}

function makeRepo(name) {
  const dir = path.join(base, name);
  fs.mkdirSync(dir, { recursive: true });
  mustOk('git', ['-c', 'user.name=UEV', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', 'init', '-q'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'a.js'), 'module.exports = 1;\n');
  gitCommit(dir);
  return dir;
}

function gitCommit(dir) {
  mustOk('git', ['add', '.'], { cwd: dir });
  mustOk('git', ['-c', 'user.name=UEV', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', 'commit', '-q', '-m', 'init'], { cwd: dir });
}

function install(dir, extra = []) {
  return run(process.execPath, [installer, '--cursor-cloud', ...extra, dir]);
}

function hook(repoDir, script, event, extra = {}) {
  const payload = {
    hook_event_name: event,
    conversation_id: 'cloud-' + path.basename(repoDir),
    generation_id: 'gen-1',
    cursor_version: '2.0.0',
    workspace_roots: [repoDir],
    cwd: repoDir,
    ...extra,
  };
  const out = mustOk(process.execPath, [script], { cwd: repoDir, input: JSON.stringify(payload) });
  return out ? JSON.parse(out) : {};
}

function bundleHook(repoDir, event, extra = {}) {
  return hook(repoDir, path.join(repoDir, '.cursor', 'uev', 'hooks', 'grok.cjs'), event, extra);
}

process.on('exit', () => {
  try { fs.rmSync(base, { recursive: true, force: true }); } catch {}
});

test('installer writes self-contained bundle, alwaysApply rule and project hooks while preserving user hooks', () => {
  const repo = makeRepo('repo-install');
  fs.mkdirSync(path.join(repo, '.cursor'), { recursive: true });
  const userHook = { command: 'node .cursor/user-guard.cjs', timeout: 15 };
  fs.writeFileSync(path.join(repo, '.cursor', 'hooks.json'), JSON.stringify({
    version: 1,
    hooks: { preToolUse: [{ command: userHook.command, matcher: 'Bash' }], afterFileEdit: [userHook] },
  }));

  const res = install(repo);
  assert.equal(res.status, 0, res.stderr);
  for (const rel of [
    'hooks/grok.cjs', 'hooks/core.cjs', 'hooks/policy.cjs', 'hooks/io.cjs',
    'skills/verify/scripts/check.cjs', 'skills/understand/scripts/memory.cjs',
    'skills/understand/references/defaults.md', 'skills/execute/SKILL.md', 'skills/verify/SKILL.md',
  ]) assert.ok(fs.existsSync(path.join(repo, '.cursor', 'uev', rel)), 'missing bundle file ' + rel);

  const rule = fs.readFileSync(path.join(repo, '.cursor', 'rules', 'uev-cloud.mdc'), 'utf8');
  assert.match(rule, /^alwaysApply: true$/m);
  const defaults = fs.readFileSync(path.join(root, 'skills', 'understand', 'references', 'defaults.md'), 'utf8').trim();
  assert.ok(rule.includes(defaults));
  assert.match(rule, /\.cursor\/uev\/skills\/verify\/scripts\/check\.cjs/);

  const merged = JSON.parse(fs.readFileSync(path.join(repo, '.cursor', 'hooks.json'), 'utf8'));
  assert.ok(merged.hooks.preToolUse.some(h => h.command === userHook.command), 'user preToolUse hook lost');
  assert.ok(merged.hooks.afterFileEdit.some(h => h.command === userHook.command), 'user afterFileEdit hook lost');
  for (const event of ['sessionStart', 'beforeSubmitPrompt', 'beforeShellExecution', 'preToolUse', 'stop']) {
    const ours = merged.hooks[event].filter(h => String(h.command).includes('.cursor/uev/hooks/grok.cjs'));
    assert.equal(ours.length, 1, 'expected one uev hook for ' + event);
    assert.equal(ours[0].command, 'node ".cursor/uev/hooks/grok.cjs"');
    assert.doesNotMatch(JSON.stringify(ours[0]), /CURSOR_PLUGIN_ROOT/);
  }
  assert.equal(merged.hooks.beforeShellExecution.find(h => String(h.command).includes('.cursor/uev')).failClosed, true);
  assert.equal(merged.hooks.preToolUse.find(h => String(h.command).includes('.cursor/uev')).failClosed, true);

  assert.notEqual(install(repo).status, 0, 'second install without --force must refuse');
  assert.equal(install(repo, ['--force']).status, 0);
  const again = JSON.parse(fs.readFileSync(path.join(repo, '.cursor', 'hooks.json'), 'utf8'));
  assert.equal(again.hooks.preToolUse.filter(h => h.command === userHook.command).length, 1);
  assert.equal(again.hooks.stop.filter(h => String(h.command).includes('.cursor/uev')).length, 1);
});

test('installer refuses foreign bundle dirs or malformed hooks.json before writing anything', () => {
  const foreign = makeRepo('repo-foreign');
  fs.mkdirSync(path.join(foreign, '.cursor', 'uev'), { recursive: true });
  fs.writeFileSync(path.join(foreign, '.cursor', 'uev', 'keep.txt'), 'keep');
  assert.notEqual(install(foreign, ['--force']).status, 0);
  assert.equal(fs.readFileSync(path.join(foreign, '.cursor', 'uev', 'keep.txt'), 'utf8'), 'keep');

  const malformed = makeRepo('repo-malformed');
  fs.mkdirSync(path.join(malformed, '.cursor'), { recursive: true });
  fs.writeFileSync(path.join(malformed, '.cursor', 'hooks.json'), '{ broken');
  assert.notEqual(install(malformed).status, 0);
  assert.equal(fs.existsSync(path.join(malformed, '.cursor', 'uev')), false);
});

test('cloud turn without sessionStart verifies against baseline and keeps baseline across stop follow-ups', () => {
  const repo = makeRepo('repo-lifecycle');
  assert.equal(install(repo).status, 0);
  gitCommit(repo);
  assert.equal(bundleHook(repo, 'beforeSubmitPrompt', { prompt: 'change a.js' }).continue, true);
  fs.writeFileSync(path.join(repo, 'a.js'), 'module.exports = 2;\n');

  const first = bundleHook(repo, 'stop', { status: 'completed', loop_count: 0 });
  assert.match(first.followup_message || '', /缺少当前版本的完整测试报告/);
  // Host auto-submits the follow-up; baseline must NOT be re-snapshotted over edits.
  bundleHook(repo, 'beforeSubmitPrompt', { prompt: first.followup_message, generation_id: 'gen-2' });
  const second = bundleHook(repo, 'stop', { status: 'completed', loop_count: 1 });
  assert.ok(second.followup_message, 'follow-up reset baseline and let unverified edits pass');

  fs.writeFileSync(path.join(repo, 'tap.test.cjs'),
    "const { test } = require('node:test');\nconst assert = require('node:assert/strict');\n" +
    "test('a', () => { assert.equal(require('./a.js'), 2); });\n");
  const checker = path.join(repo, '.cursor', 'uev', 'skills', 'verify', 'scripts', 'check.cjs');
  mustOk(process.execPath, [checker, 'run', '--', process.execPath, '--test', '--test-reporter=tap', 'tap.test.cjs'], { cwd: repo });
  let allowed = bundleHook(repo, 'stop', { status: 'completed', loop_count: 2 });
  assert.match(allowed.followup_message || '', /^Check only project memory/);
  assert.equal(fs.existsSync(path.join(repo, 'memory')), false);
  allowed = bundleHook(repo, 'stop', { status: 'completed', loop_count: 3 });
  assert.deepEqual(allowed, {});
  assert.equal(fs.existsSync(path.join(repo, 'memory')), false);
});

test('lazy baseline covers turns whose hooks only start once the cloud environment is writable', () => {
  const repo = makeRepo('repo-lazy');
  assert.equal(install(repo).status, 0);
  gitCommit(repo);
  // Read-only turns run no hooks, so the first hook is preToolUse in the writable phase.
  assert.deepEqual(bundleHook(repo, 'preToolUse', { tool_name: 'Write', tool_input: { file_path: 'a.js' } }), { permission: 'allow' });
  fs.writeFileSync(path.join(repo, 'a.js'), 'module.exports = 99;\n');
  assert.match(bundleHook(repo, 'stop', { status: 'completed' }).followup_message || '', /缺少当前版本的完整测试报告/);
  assert.deepEqual(bundleHook(repo, 'stop', { status: 'aborted' }), {});

  // Shell guard also works without any prior prompt hook and ignores subagents.
  const turnsDir = path.join(state, 'turns');
  const before = fs.existsSync(turnsDir) ? fs.readdirSync(turnsDir).length : 0;
  assert.equal(bundleHook(repo, 'beforeShellExecution', { command: 'git reset --hard HEAD', conversation_id: 'conv-shell' }).permission, 'deny');
  const afterShell = fs.readdirSync(turnsDir).length;
  assert.ok(afterShell > before, 'shell turn baseline was not recorded');
  bundleHook(repo, 'preToolUse', { conversation_id: 'conv-sub', subagentType: 'explore', tool_name: 'Shell', tool_input: { command: 'git status' } });
  assert.equal(fs.readdirSync(turnsDir).length, afterShell, 'subagent created or modified a main turn record');
});

test('multi-repo cloud hooks for one prompt keep every repository baseline', () => {
  const repoA = makeRepo('repo-multi-a');
  const repoB = makeRepo('repo-multi-b');
  assert.equal(install(repoA).status, 0);
  assert.equal(install(repoB).status, 0);
  // Do not commit the installed bundle so only source edits are clean diffs? Commit it so .cursor is clean.
  gitCommit(repoA);
  gitCommit(repoB);

  const conv = { conversation_id: 'conv-multi', generation_id: 'gen-multi' };
  bundleHook(repoA, 'beforeSubmitPrompt', { ...conv, prompt: 'edit both repos' });
  bundleHook(repoB, 'beforeSubmitPrompt', { ...conv, prompt: 'edit both repos' });
  // Edit only repo A after repo B's hook ran: losing A's baseline would pass this stop.
  fs.writeFileSync(path.join(repoA, 'a.js'), 'module.exports = 42;\n');
  const out = bundleHook(repoA, 'stop', { ...conv, status: 'completed', loop_count: 0 });
  assert.match(out.followup_message || '', /缺少当前版本的完整测试报告/);
});
