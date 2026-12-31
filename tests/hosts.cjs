'use strict';
// Simulated Grok Build and Codex host suite. Repositories and state are temporary.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'uev hosts '));
const dir = path.join(base, '示例 project');
const state = path.join(base, 'state');
fs.mkdirSync(dir);
const grok = path.resolve(__dirname, '../hooks/grok.cjs');
const codex = path.resolve(__dirname, '../hooks/codex.cjs');
const installer = path.resolve(__dirname, '../install.cjs');
const env = { ...process.env, UEV_HOME: state, GIT_CONFIG_GLOBAL: path.join(base, 'unused'), GIT_CONFIG_NOSYSTEM: '1' };
for (const k of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'PLUGIN_ROOT', 'CLAUDE_PLUGIN_ROOT', 'GROK_PLUGIN_ROOT', 'GROK_HOOK_EVENT', 'CURSOR_PLUGIN_ROOT']) delete env[k];

function run(cmd, args, input, status = 0) {
  const r = spawnSync(cmd, args, { env, cwd: dir, input, encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, status, (r.error?.message || '') + r.stderr + r.stdout);
  return (status ? r.stderr : r.stdout).trim();
}
const git = (...args) => run('git', ['-c', 'user.name=UEV', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', ...args]);
let count = 0;
function test(label, fn) { fn(); console.log('PASS', ++count, label); }

try {
  test('manifests point at host-specific hook files, not Claude hooks/hooks.json', () => {
    const root = path.resolve(__dirname, '..');
    const tui = JSON.parse(fs.readFileSync(path.join(root, '.grok-plugin/plugin.json'), 'utf8'));
    const window = JSON.parse(fs.readFileSync(path.join(root, '.cursor-plugin/plugin.json'), 'utf8'));
    const plugin = JSON.parse(fs.readFileSync(path.join(root, '.codex-plugin/plugin.json'), 'utf8'));
    assert.equal(tui.hooks, './hooks/grok-tui.json');
    assert.equal(window.hooks, './hooks/grok-window.json');
    assert.equal(plugin.hooks, './hooks/codex.json');
    const primary = JSON.parse(fs.readFileSync(path.join(root, 'plugin.json'), 'utf8'));
    assert.equal(primary.extensions['com.openai'].hooks, plugin.hooks);
    assert.equal(primary.version, plugin.version);
    const tuiHooks = JSON.parse(fs.readFileSync(path.join(root, 'hooks/grok-tui.json'), 'utf8'));
    const windowHooks = JSON.parse(fs.readFileSync(path.join(root, 'hooks/grok-window.json'), 'utf8'));
    const codexHooks = JSON.parse(fs.readFileSync(path.join(root, 'hooks/codex.json'), 'utf8'));
    assert.ok(tuiHooks.hooks.SessionStart && tuiHooks.hooks.PreToolUse && tuiHooks.hooks.Stop);
    assert.equal(windowHooks.version, 1);
    assert.ok(windowHooks.hooks.sessionStart && windowHooks.hooks.beforeSubmitPrompt && windowHooks.hooks.stop);
    assert.equal(codexHooks.hooks.PreToolUse[0].matcher, 'Bash');
    assert.match(tuiHooks.hooks.Stop[0].hooks[0].command, /GROK_PLUGIN_ROOT/);
    assert.match(windowHooks.hooks.stop[0].command, /CURSOR_PLUGIN_ROOT/);
    assert.match(codexHooks.hooks.Stop[0].hooks[0].command, /PLUGIN_ROOT/);
    const claudeHooks = JSON.parse(fs.readFileSync(path.join(root, 'hooks/hooks.json'), 'utf8'));
    for (const tool of ['Bash','PowerShell','run_terminal_command'])
      assert.match(tool, new RegExp('^(' + claudeHooks.hooks.PreToolUse[0].matcher + ')$'));
    assert.match(claudeHooks.hooks.PreToolUse[0].hooks[0].args[0], /dispatch\.cjs/);
  });

  test('dispatch and gate deny a live Grok TUI PreToolUse payload', () => {
    const payload = JSON.stringify({
      hookEventName: 'pre_tool_use', hook_event_name: 'PreToolUse', sessionId: 'live-grok',
      cwd: dir, workspaceRoot: dir, toolName: 'run_terminal_command',
      toolInput: { command: 'git reset --hard HEAD' },
    });
    const dispatched = JSON.parse(run(process.execPath, [path.resolve(__dirname, '../hooks/dispatch.cjs')], payload));
    assert.equal(dispatched.decision, 'deny');
    const gated = JSON.parse(run(process.execPath, [path.resolve(__dirname, '../hooks/gate.cjs')], payload));
    assert.equal(gated.hookSpecificOutput.permissionDecision, 'deny');
    const codexPayload = JSON.stringify({
      hook_event_name: 'PreToolUse', session_id: 'codex-dispatch', cwd: dir,
      tool_name: 'Bash', tool_input: { command: 'git reset --hard HEAD' },
    });
    const dispatchedCodex = spawnSync(process.execPath, [path.resolve(__dirname, '../hooks/dispatch.cjs')], {
      env: { ...env, PLUGIN_ROOT: path.resolve(__dirname, '..'), CLAUDE_PLUGIN_ROOT: path.resolve(__dirname, '..') },
      cwd: dir, input: codexPayload, encoding: 'utf8', timeout: 20000,
    });
    assert.equal(dispatchedCodex.status, 0, dispatchedCodex.stderr + dispatchedCodex.stdout);
    assert.equal(JSON.parse(dispatchedCodex.stdout).hookSpecificOutput.permissionDecision, 'deny');
  });

  test('dispatch keeps Claude acceptEdits/dontAsk on gate.cjs and routes turn_id to codex.cjs', () => {
    const dispatch = path.resolve(__dirname, '../hooks/dispatch.cjs');
    for (const mode of ['acceptEdits', 'dontAsk']) {
      const r = spawnSync(process.execPath, [dispatch], {
        env: { ...env },
        cwd: dir,
        input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'claude-' + mode, cwd: dir, permission_mode: mode }),
        encoding: 'utf8',
        timeout: 20000,
      });
      assert.equal(r.status, 0, r.stderr + r.stdout);
      assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /uev:execute/);
    }
    const cxTurn = spawnSync(process.execPath, [dispatch], {
      env: { ...env },
      cwd: dir,
      input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'codex-turn', turn_id: 'turn-1', cwd: dir }),
      encoding: 'utf8',
      timeout: 20000,
    });
    assert.equal(cxTurn.status, 0, cxTurn.stderr + cxTurn.stdout);
    assert.match(JSON.parse(cxTurn.stdout).hookSpecificOutput.additionalContext, /execute skill/);
  });

  const tui = (event, extra = {}) => JSON.parse(run(process.execPath, [grok], JSON.stringify({
    hook_event_name: event, sessionId: 'grok-tui-1', cwd: dir, workspaceRoot: dir, ...extra,
  })) || '{}');
  const win = (event, extra = {}) => JSON.parse(run(process.execPath, [grok], JSON.stringify({
    hook_event_name: event, conversation_id: 'grok-win-1', cursor_version: '1.7.2',
    workspace_roots: [dir], cwd: dir, ...extra,
  })) || '{}');
  const cx = (event, extra = {}) => JSON.parse(run(process.execPath, [codex], JSON.stringify({
    hook_event_name: event, session_id: 'codex-1', cwd: dir, ...extra,
  })) || '{}');

  test('Grok TUI SessionStart injects defaults and checker path and skips subagents', () => {
    const out = tui('SessionStart');
    const defaults = fs.readFileSync(path.resolve(__dirname, '../skills/understand/references/defaults.md'), 'utf8').trim();
    assert.ok(out.hookSpecificOutput.additionalContext.includes(defaults));
    assert.match(out.hookSpecificOutput.additionalContext, /UEV checker/);
    assert.deepEqual(tui('SessionStart', { subagentType: 'explore' }), {});
  });

  test('Grok TUI UserPromptSubmit snapshots a turn and PreToolUse guards git', () => {
    assert.deepEqual(tui('UserPromptSubmit', { prompt: 'edit' }), {});
    assert.equal(tui('PreToolUse', { toolName: 'run_terminal_command', toolInput: { command: 'git reset --hard' } }).decision, 'deny');
    assert.equal(tui('PreToolUse', { toolName: 'run_terminal_command', toolInput: { command: 'git status' } }).decision, 'allow');
    assert.equal(tui('PreToolUse', { toolName: 'read_file', toolInput: { path: 'README.md' } }).decision, 'allow');
  });

  test('Grok Agents Window uses permission and followup_message contracts', () => {
    const start = win('sessionStart', { session_id: 'grok-win-1' });
    assert.ok(start.additional_context.includes('execute skill'));
    assert.match(start.additional_context, /UEV checker/);
    assert.deepEqual(win('beforeSubmitPrompt', { prompt: 'fix it' }), { continue: true });
    const deny = win('beforeShellExecution', { command: 'git clean -fd' });
    assert.equal(deny.permission, 'deny');
    assert.equal(win('beforeShellExecution', { command: 'git status' }).permission, 'allow');
    assert.equal(win('preToolUse', { tool_name: 'Shell', tool_input: { command: 'git push --force' } }).permission, 'deny');
    git('init', '-q');
    fs.writeFileSync(path.join(dir, 'a.js'), 'one');
    win('beforeSubmitPrompt', { prompt: 'change' });
    fs.writeFileSync(path.join(dir, 'a.js'), 'two');
    const blocked = win('stop', { status: 'completed', loop_count: 0 });
    assert.match(blocked.followup_message, /缺少当前版本的完整测试报告/);
    assert.deepEqual(win('stop', { status: 'aborted' }), {});
  });

  test('Grok TUI Stop blocks unverified changes and ignores session-end fires', () => {
    tui('UserPromptSubmit', { prompt: 'again', sessionId: 'grok-tui-stop' });
    fs.writeFileSync(path.join(dir, 'a.js'), 'three');
    const blocked = JSON.parse(run(process.execPath, [grok], JSON.stringify({
      hook_event_name: 'Stop', sessionId: 'grok-tui-stop', cwd: dir, reason: 'end_turn',
    })) || '{}');
    assert.equal(blocked.decision, 'block');
    const end = JSON.parse(run(process.execPath, [grok], JSON.stringify({
      hook_event_name: 'Stop', sessionId: 'grok-tui-stop', cwd: dir, reason: 'shutdown',
    })) || '{}');
    assert.deepEqual(end, {});
  });

  test('Codex SessionStart, prompt baseline, Bash guard and Stop JSON', () => {
    const start = cx('SessionStart', { source: 'startup' });
    assert.equal(start.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.match(start.hookSpecificOutput.additionalContext, /execute skill/);
    const begin = cx('UserPromptSubmit', { prompt: 'ship it' });
    assert.match(begin.hookSpecificOutput.additionalContext, /UEV checker/);
    const deny = cx('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'git reset --hard HEAD' } });
    assert.equal(deny.hookSpecificOutput.permissionDecision, 'deny');
    assert.deepEqual(cx('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'git status' } }), {});
    assert.deepEqual(cx('PreToolUse', { tool_name: 'apply_patch', tool_input: { command: 'git reset --hard' } }), {});
    fs.writeFileSync(path.join(dir, 'a.js'), 'codex');
    const stop = cx('Stop', { stop_hook_active: false });
    assert.equal(stop.decision, 'block');
    assert.match(stop.reason, /缺少当前版本的完整测试报告/);
  });

  test('install.cjs --grok/--cursor/--codex copy native plugin files', () => {
    for (const [flag, files] of [
      ['--grok', ['.grok-plugin/plugin.json', 'hooks/grok.cjs', 'hooks/grok-tui.json', 'hooks/dispatch.cjs', 'skills/verify/SKILL.md']],
      ['--cursor', ['.cursor-plugin/plugin.json', 'hooks/grok.cjs', 'hooks/grok-window.json']],
      ['--codex', ['.codex-plugin/plugin.json', 'hooks/codex.cjs', 'hooks/codex.json']],
    ]) {
      const target = path.join(base, flag.slice(2) + '-plugin');
      run(process.execPath, [installer, flag, target]);
      for (const rel of files) assert.ok(fs.existsSync(path.join(target, rel)), 'missing ' + rel);
      assert.match(run(process.execPath, [installer, flag, target], undefined, 1), /已存在/);
      const personal = path.join(target, 'skills', 'personal.md');
      fs.writeFileSync(personal, 'keep');
      run(process.execPath, [installer, flag, '--force', target]);
      assert.equal(fs.readFileSync(personal, 'utf8'), 'keep');
    }
    assert.equal(fs.existsSync(path.join(base, 'grok-plugin', 'plugin.json')), false);
  });

  test('force rejects unrelated directories and linked subtrees before copying', () => {
    const other = path.join(base, 'unrelated');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'README.md'), 'keep');
    run(process.execPath, [installer, '--codex', '--force', other], undefined, 1);
    const target = path.join(base, 'link-check');
    run(process.execPath, [installer, '--codex', target]);
    fs.renameSync(path.join(target, 'skills'), path.join(target, 'old-skills'));
    fs.symlinkSync(other, path.join(target, 'skills'), 'junction');
    run(process.execPath, [installer, '--codex', '--force', target], undefined, 1);
    assert.deepEqual(fs.readdirSync(other), ['README.md']);
    assert.equal(fs.readFileSync(path.join(other, 'README.md'), 'utf8'), 'keep');
  });

  test('real grok inspect loads grok-tui.json from a --grok install when the CLI exists', () => {
    const grokBin = spawnSync('grok', ['--version'], { encoding: 'utf8' });
    if (grokBin.status !== 0) return;
    const home = path.join(base, 'grok-home');
    const target = path.join(home, 'plugins', 'uev');
    run(process.execPath, [installer, '--grok', target]);
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'config.toml'), '[plugins]\nenabled = ["uev"]\n');
    const inspect = spawnSync('grok', ['inspect', '--json'], {
      encoding: 'utf8',
      env: { ...env, GROK_HOME: home, HOME: path.join(base, 'home') },
      cwd: dir,
    });
    assert.equal(inspect.status, 0, inspect.stderr + inspect.stdout);
    const report = JSON.parse(inspect.stdout);
    const hook = (report.hooks || []).find(item => item.source?.plugin_name === 'uev');
    assert.ok(hook, 'uev plugin hooks missing from grok inspect');
    assert.match(String(hook.target), /grok-tui\.json$/);
    assert.equal(report.plugins.find(item => item.name === 'uev')?.provides?.skills, 3);
  });
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}
console.log('PASSED', count, 'host tests');
