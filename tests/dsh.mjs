import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'uev dsh tests '));
const state = path.join(base, 'state');
process.env.UEV_HOME = state;
process.env.GIT_CONFIG_GLOBAL = path.join(base, 'unused');
process.env.GIT_CONFIG_NOSYSTEM = '1';
for (const key of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete process.env[key];

const { apply } = await import(pathToFileURL(path.join(root, 'dsh', 'index.js')).href);
const defaults = fs.readFileSync(path.join(root, 'skills', 'understand', 'references', 'defaults.md'), 'utf8').trim();
const repoA = path.join(base, 'repo a');
const repoB = path.join(base, 'repo b');
fs.mkdirSync(repoA); fs.mkdirSync(repoB);
const cwdRef = { cwd: repoA };

function git(cwd, ...args) {
  const result = spawnSync('git', ['-c', 'user.name=UEV', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, env: process.env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result.stdout.trim();
}
const put = (cwd, file, data) => { fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true }); fs.writeFileSync(path.join(cwd, file), data); };
const turnFile = id => path.join(state, 'turns', createHash('sha256').update(id).digest('hex') + '.json');

function makeHost() {
  const rec = { guards: [], tools: new Map(), listeners: new Map(), sections: [], skills: [], logs: [] };
  const skills = { register(skill) { rec.skills.push(skill); return () => {}; } };
  const systemPrompt = {
    section(section) { rec.sections.push(section); return () => {}; },
    getSectionOrder(name) { return name === 'BEHAVIOR_PROGRESS_UPDATES' ? 100 : 0; },
  };
  const scope = { skills, systemPrompt };
  const ctx = {
    tools: {
      guard(fn) { rec.guards.push(fn); return () => {}; },
      register(definition) { rec.tools.set(definition.name, definition); return () => {}; },
    },
    on(event, fn) { if (!rec.listeners.has(event)) rec.listeners.set(event, []); rec.listeners.get(event).push(fn); return () => {}; },
    inject(_deps, callback) { callback(scope); },
    get(name) {
      if (name === 'workingDirectory') return { get: () => cwdRef.cwd, defaultDirectory: cwdRef.cwd };
      if (name === 'skills') return skills;
      if (name === 'systemPrompt') return systemPrompt;
      return undefined;
    },
    logger: { info(text) { rec.logs.push(text); }, warn() {} },
  };
  return { ctx, rec };
}

async function preStep(rec, agent, turn, step, messages = []) {
  for (const listener of rec.listeners.get('agent/pre-step') || []) {
    const decision = await listener({ agent, turn, step, signal: new AbortController().signal, messages }, async () => ({ kind: 'enter', messages: [] }));
    assert.equal(decision.kind, 'enter');
  }
}
async function stopTurn(rec, agent, turn) {
  const steered = [];
  const proxy = Object.create(agent);
  proxy.steer = message => { steered.push(message); };
  for (const listener of rec.listeners.get('agent/turn-stopping') || []) {
    await listener({ agent: proxy, turn, signal: new AbortController().signal });
  }
  return steered;
}
async function callTool(rec, agent, args) {
  const tool = rec.tools.get('uev_check');
  assert.ok(tool, 'uev_check must be registered');
  return tool.execute(args, { agent, signal: new AbortController().signal });
}
const agent = id => ({ isSubagent: false, session: { id, header: { cwd: repoA } } });

let count = 0;
async function test(label, fn) {
  await fn();
  console.log('PASS', ++count, label);
}

try {
  const { ctx, rec } = makeHost();
  apply(ctx, {});

  await test('Bundle manifest, exports and display resources exist', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(manifest.name, 'uev-dsh');
    assert.equal(manifest.type, 'module');
    assert.equal(manifest.dsh.bundle.patch, './dsh/cordis.patch.yml');
    assert.ok(manifest.engines.dsh);
    assert.equal(manifest.exports['.'], './dsh/index.js');
    for (const rel of ['dsh/index.js', 'dsh/lib/checker.js', 'dsh/lib/skills.js', 'dsh/lib/context.js', 'dsh/cordis.patch.yml',
      'dsh/locale/en.json', 'dsh/locale/zh.json', 'dsh/icon.svg', 'skills/verify/scripts/check.cjs', 'hooks/core.cjs', 'hooks/policy.cjs']) {
      assert.ok(fs.existsSync(path.join(root, rel)), 'missing ' + rel);
    }
    for (const locale of ['en', 'zh']) {
      const meta = JSON.parse(fs.readFileSync(path.join(root, 'dsh', 'locale', locale + '.json'), 'utf8')).meta;
      assert.ok(meta.title && meta.description);
      assert.ok(meta.detail && fs.existsSync(path.join(root, meta.detail)), 'missing detail document ' + meta.detail);
    }
    assert.ok(fs.existsSync(path.join(root, 'docs', 'DSH.zh.md')));
    assert.match(fs.readFileSync(path.join(root, 'dsh', 'icon.svg'), 'utf8'), /<svg[^>]+viewBox="0 0 36 36"/);
  });

  await test('Registers the five skills with their invocation policy and resources', () => {
    assert.deepEqual(rec.skills.map(skill => skill.name).sort(), ['acceptance', 'execute', 'simplify', 'understand', 'verify']);
    const understand = rec.skills.find(skill => skill.name === 'understand');
    assert.deepEqual(rec.skills.find(skill => skill.name === 'simplify').invocation,
      { modelInvocable: false, userInvocable: true });
    const acceptance = rec.skills.find(skill => skill.name === 'acceptance');
    assert.deepEqual(acceptance.invocation, { modelInvocable: false, userInvocable: true });
    assert.ok(fs.existsSync(path.join(acceptance.resourceBase.path, 'scripts/control.mjs')));
    assert.deepEqual(understand.invocation, { modelInvocable: false, userInvocable: true });
    for (const name of ['execute', 'verify']) {
      const skill = rec.skills.find(candidate => candidate.name === name);
      assert.deepEqual(skill.invocation, { modelInvocable: true, userInvocable: true });
      assert.equal(skill.resourceBase.kind, 'directory');
      assert.ok(fs.existsSync(path.join(skill.resourceBase.path, 'SKILL.md')));
    }
    assert.ok(understand.content.startsWith('# Understand'));
    assert.ok(!understand.content.startsWith('---'));
  });

  await test('Adds shared defaults only for main-agent system prompts', () => {
    const section = rec.sections.find(candidate => candidate.name === 'uev:defaults');
    assert.ok(section);
    assert.equal(section.order, 100);
    assert.equal(section.interpolate, false);
    const main = section.text({ session: { id: 'main', header: {} } });
    assert.ok(main.includes(defaults));
    assert.match(main, /uev_check/);
    assert.equal(section.text({ session: { id: 'sub', header: { origin: 'subagent' } } }), '');
    assert.equal(section.text({ session: { id: 'sub2', header: { delegationDepth: 1 } } }), '');
    assert.equal(section.text({}), '');
  });

  await test('Synchronous tool guard blocks destructive direct Git commands only', () => {
    const guard = rec.guards[0];
    assert.ok(guard);
    for (const [name, args] of [
      ['bash', { command: 'git reset --hard HEAD' }],
      ['pwsh', { command: 'git push origin main --force' }],
      ['terminal_send', { sessionId: 'x', text: 'git clean -fd' }],
    ]) {
      const denial = guard({ name, arguments: args });
      assert.ok(denial && /UEV/.test(denial.reason), name);
      assert.equal(denial.info.code, 'UEV_GIT_GUARD');
    }
    assert.equal(guard({ name: 'bash', arguments: { command: 'git status' } }), undefined);
    assert.equal(guard({ name: 'bash', arguments: { command: 'git clean -fd --dry-run' } }), undefined);
    assert.equal(guard({ name: 'read', arguments: { command: 'git reset --hard' } }), undefined);
  });

  await test('Registers uev_check with a bounded schema and validates arguments', async () => {
    const tool = rec.tools.get('uev_check');
    assert.ok(tool);
    assert.match(tool.description, /TAP 13\/14/);
    assert.match(tool.description, /"a.test.js","b.test.js"/);
    await assert.rejects(() => tool.execute({ action: 'run', command: 'node --test' }, {}), /Example: .*"command":\["node"/);
    assert.deepEqual(tool.parameters.properties.action.enum, ['run', 'bind', 'status', 'unbind']);
    assert.ok(Array.isArray(tool.output.render({}, { action: 'run', ok: true, code: 0, output: 'x' })));
    assert.match(tool.output.render({}, { action: 'status', ok: false, code: 1, output: 'x' })[0].text, /not verified/);
    assert.match(tool.output.render({}, { action: 'run', ok: false, code: 1, output: 'x' })[0].text, /failed/);
    await assert.rejects(() => tool.execute({ action: 'other' }, { agent: agent('validate') }), /invalid action/);
    await assert.rejects(() => tool.execute({ action: 'bind' }, { agent: agent('validate') }), /bind requires command/);
    await assert.rejects(() => tool.execute({ action: 'status', command: ['x'] }, { agent: agent('validate') }), /only valid/);
  });

  git(repoA, 'init', '-q');
  put(repoA, 'value.txt', 'ok');
  put(repoA, 'case.cjs', "const test=require('node:test');const assert=require('node:assert');test('value stays ok',()=>{assert.equal(require('node:fs').readFileSync('value.txt','utf8'),'ok')});");
  git(repoA, 'add', '.');
  git(repoA, 'commit', '-qm', 'initial');
  git(repoB, 'init', '-q');
  put(repoB, 'b.txt', 'one');
  git(repoB, 'add', '.');
  git(repoB, 'commit', '-qm', 'initial');
  const command = [process.execPath, '--test', '--test-reporter=tap', 'case.cjs'];

  await test('Missing evidence keeps the turn open, and a flat TAP run closes it', async () => {
    const main = agent('dsh-turn-1');
    cwdRef.cwd = repoA;
    await preStep(rec, main, 1, 1);
    assert.ok(fs.existsSync(turnFile('dsh-turn-1')));
    const missing = await callTool(rec, main, { action: 'run' });
    assert.equal(missing.ok, false);
    assert.match(missing.output, /Example: .*"command"/);
    put(repoA, 'value.txt', 'broken');
    let steered = await stopTurn(rec, main, 1);
    assert.equal(steered.length, 1);
    assert.match(steered[0].content[0].text, /UEV 未通过/);
    assert.match(steered[0].content[0].text, /缺少当前版本的完整测试报告/);
    assert.equal(steered[0].role, 'user');
    assert.equal(steered[0].source.kind, 'uev');
    let result = await callTool(rec, main, { action: 'run', command });
    assert.equal(result.ok, false, result.output);
    put(repoA, 'value.txt', 'ok');
    put(repoA, 'note.js', '// changed after the baseline');
    result = await callTool(rec, main, { action: 'run', command });
    assert.equal(result.ok, true, result.output);
    assert.match(result.output, /临时报告/);
    steered = await stopTurn(rec, main, 1);
    assert.equal(steered.length, 0);
    assert.ok(rec.logs.some(line => /临时报告/.test(line)));
    assert.equal(fs.existsSync(turnFile('dsh-turn-1')), false);
  });

  await test('A bound check runs asynchronously at turn end and its failure steers the agent', async () => {
    const main = agent('dsh-turn-1');
    let result = await callTool(rec, main, { action: 'bind', command });
    assert.equal(result.ok, true, result.output);
    assert.match(result.output, /已登记/);
    await preStep(rec, main, 2, 1);
    put(repoA, 'value.txt', 'broken');
    let steered = await stopTurn(rec, main, 2);
    assert.equal(steered.length, 1);
    assert.match(steered[0].content[0].text, /检查未通过，退出码/);
    put(repoA, 'value.txt', 'ok');
    put(repoA, 'note.js', '// changed again');
    steered = await stopTurn(rec, main, 2);
    assert.equal(steered.length, 0);
    assert.ok(rec.logs.some(line => /已登记检查通过/.test(line)));
    result = await callTool(rec, main, { action: 'status' });
    assert.equal(result.ok, true, result.output);
  });

  await test('Host launch failures do not repeatedly start a bound runner without a receipt', async () => {
    const { default: core } = await import(pathToFileURL(path.join(root, 'hooks/core.cjs')).href);
    const file = turnFile('blocked-launch');
    core.check.write(file, core.newTurn(repoA));
    put(repoA, 'blocked.js', 'first');
    let calls = 0;
    const options = { runBound: () => { calls++; throw Error('sandbox denied execution'); } };
    const first = await core.finishTurn(file, options);
    assert.equal(first.action, 'block');
    assert.match(first.reason, /验收受阻.*sandbox denied execution/);
    const last = await core.finishTurn(file, options);
    assert.equal(last.terminated, true);
    assert.match(last.notice, /自动验收已受阻/);
    assert.equal(calls, 1);
    assert.equal(fs.existsSync(file), false);
  });

  await test('A session that moves to another repository verifies both projects', async () => {
    const main = agent('dsh-turn-2');
    cwdRef.cwd = repoA;
    await preStep(rec, main, 1, 1);
    cwdRef.cwd = repoB;
    await preStep(rec, main, 1, 2);
    const record = JSON.parse(fs.readFileSync(turnFile('dsh-turn-2'), 'utf8'));
    assert.deepEqual(Object.keys(record.projects).sort(), [fs.realpathSync.native(repoA), fs.realpathSync.native(repoB)].sort());
    put(repoB, 'b.txt', 'two');
    const steered = await stopTurn(rec, main, 1);
    assert.equal(steered.length, 1);
    assert.match(steered[0].content[0].text, /缺少当前版本的完整测试报告/);
  });

  await test('Subagents neither capture baselines nor steer at turn end', async () => {
    const sub = { isSubagent: true, session: { id: 'dsh-sub', header: { origin: 'subagent' } } };
    await preStep(rec, sub, 1, 1);
    assert.equal(fs.existsSync(turnFile('dsh-sub')), false);
    put(repoB, 'b.txt', 'three');
    assert.deepEqual(await stopTurn(rec, sub, 1), []);
  });

  await test('Repeated failures end automatic retries with a final steering notice', async () => {
    const main = agent('dsh-turn-3');
    cwdRef.cwd = repoA;
    put(repoA, 'value.txt', 'broken');
    await preStep(rec, main, 1, 1);
    put(repoA, 'value.txt', 'still broken');
    let steered = await stopTurn(rec, main, 1);
    assert.equal(steered.length, 1);
    assert.match(steered[0].content[0].text, /检查未通过，退出码/);
    steered = await stopTurn(rec, main, 1);
    assert.equal(steered.length, 1);
    assert.match(steered[0].content[0].text, /终止自动重试.*检查未通过/);
    assert.doesNotMatch(steered[0].content[0].text, /Check only project memory/);
    assert.equal(fs.existsSync(turnFile('dsh-turn-3')), false);
    assert.deepEqual(await stopTurn(rec, main, 1), []);
  });

  await test('Unbind removes the registration and stale records', async () => {
    const main = agent('dsh-turn-1');
    let result = await callTool(rec, main, { action: 'unbind' });
    assert.equal(result.ok, true, result.output);
    result = await callTool(rec, main, { action: 'status' });
    assert.equal(result.ok, false);
  });

  for (const first of [repoA, repoB]) {
    await test('A changed binding cannot hide missing evidence, first repo ' + path.basename(first), async () => {
      const main = agent('mixed-' + path.basename(first));
      cwdRef.cwd = first;
      await preStep(rec, main, 1, 1);
      cwdRef.cwd = first === repoA ? repoB : repoA;
      await preStep(rec, main, 1, 2);
      cwdRef.cwd = repoA;
      put(repoA, 'value.txt', 'ok');
      const bound = await callTool(rec, main, { action: 'bind', command });
      assert.equal(bound.ok, true, bound.output);
      put(repoB, 'b.txt', 'unchecked ' + first);
      const [notice] = await stopTurn(rec, main, 1);
      assert.match(notice.content[0].text, /缺少当前版本的完整测试报告/);
      assert.match(notice.content[0].text, /更改了验收基线/);
      assert.equal(JSON.parse(fs.readFileSync(turnFile(main.session.id))).blocks, 1);
      assert.equal((await callTool(rec, main, {action:'unbind'})).ok, true);
      put(repoA, 'value.txt', 'reset for next case');
    });
  }

  await test('Project memory follows the active workspace without replacing the final answer', async () => {
    const main = agent('memory');
    const section = rec.sections.find(s => s.name === 'uev:defaults');
    cwdRef.cwd = repoA;
    put(repoA, 'memory/build/MEMORY.md', '---\nname: build\ndescription: Build notes\n---\nPrivate body');
    const context = section.text(main);
    assert.match(context, /Build notes/);
    assert.doesNotMatch(context, /Private body/);
    for (const turn of [1, 2]) {
      await preStep(rec, main, turn, 1, turn === 1 ? [{ role: 'user', content: [{ type: 'text', text: '同意，就这么做' }] }] : []);
      assert.match(section.text(main), /Build notes/);
      assert.doesNotMatch(section.text(main), /silently review project memory|append a short proposal|memory\.cjs init/);
      assert.deepEqual(await stopTurn(rec, main, turn), []);
    }
    cwdRef.cwd = repoB;
    assert.doesNotMatch(section.text(main), /Build notes/);
  });
  console.log('PASSED', count, 'DSH tests');
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}
