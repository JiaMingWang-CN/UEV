#!/usr/bin/env node
// UEV control runner. Installed unmodified as .uev/control.mjs by `init`.
// Project-specific code belongs in .uev/journeys.mjs, so this file stays replaceable.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn as launch, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HELP = `node .uev/control.mjs <command>
  list                     compare .uev/features with .uev/journeys.mjs
  doctor                   start the app in isolation, check it, stop it
  run [ID ...]             drive automated journeys (default: all), print flat TAP
  up                       keep an isolated app running for manual driving (run in the background)
  down RUN                 stop the app started by up
  record ID pass|fail|blocked "actual result" [evidence-file ...]
                           save the verdict of a manual journey
From an installed skill: node <skill>/scripts/control.mjs init   (run in the project root)
Evidence: ~/.uev/acceptance/<project>/<run>/ (UEV_HOME overrides ~/.uev).
Exit codes: 0 passed, 1 failed, 2 usage or setup problem.`;

const self = fileURLToPath(import.meta.url);
const windows = process.platform === 'win32';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sha = data => createHash('sha256').update(data).digest('hex');
const json = value => JSON.stringify(value, null, 2);
class Usage extends Error {}
function need(ok, message) { if (!ok) throw new Usage(message); }

function projectRoot() {
  need(path.basename(path.dirname(self)) === '.uev', 'Run the copy in the project: node .uev/control.mjs. To create it, run init from the project root.');
  return path.dirname(path.dirname(self));
}

function init() {
  const dir = path.join(process.cwd(), '.uev');
  const assets = path.join(path.dirname(self), '..', 'assets');
  need(fs.existsSync(assets), 'Run init from the installed acceptance skill, not from the project copy.');
  const regular = (file, directory) => {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    need(!stat || (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1), 'Refusing to write through a link or unexpected type: ' + file);
    return Boolean(stat);
  };
  regular(dir, true);
  const runner = path.join(dir, 'control.mjs'), journeys = path.join(dir, 'journeys.mjs'), features = path.join(dir, 'features');
  regular(runner); regular(features, true);
  const kept = regular(journeys);
  fs.mkdirSync(features, { recursive: true });
  // Replace the directory entry, never truncate the existing inode.
  const staged = path.join(dir, '.control-' + randomUUID());
  fs.copyFileSync(self, staged, fs.constants.COPYFILE_EXCL);
  try {
    if (!kept) fs.copyFileSync(path.join(assets, 'journeys.mjs'), journeys, fs.constants.COPYFILE_EXCL);
    regular(runner);
    fs.renameSync(staged, runner);
  } finally { fs.rmSync(staged, { force: true }); }
  return { runner, journeys: kept ? 'kept' : 'created', next: 'Fill in .uev/journeys.mjs, add .uev/features/<feature>.md, then run: node .uev/control.mjs list' };
}

// Every sub-feature is either driven by a journey or explicitly manual.
function readMap(root, journeys) {
  const dir = path.join(root, '.uev', 'features');
  const entries = [], problems = [];
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.md') && f !== 'README.md').sort() : [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n');
    const section = /^## Sub-features\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text)?.[1] ?? '';
    const rows = section.split('\n').filter(line => line.startsWith('- '));
    if (!rows.length) problems.push(`${file}: no entries under "## Sub-features"`);
    for (const row of rows) {
      const match = /^- `([a-z0-9]+(?:-[a-z0-9]+)*)` \((auto|manual)\) (\S.*)$/.exec(row);
      if (!match) { problems.push(`${file}: expected "- \`id\` (auto|manual) expected result", got: ${row}`); continue; }
      const [, id, mode, expected] = match;
      if (entries.some(e => e.id === id)) problems.push(`${file}: duplicate ID ${id}`);
      entries.push({ id, mode, expected, file });
    }
  }
  if (!files.length) problems.push('.uev/features has no feature files');
  for (const e of entries) {
    const coded = typeof journeys[e.id] === 'function';
    if (e.mode === 'auto' && !coded) problems.push(`${e.id}: marked auto but journeys.mjs has no such journey`);
    if (e.mode === 'manual' && coded) problems.push(`${e.id}: has a journey but is marked manual`);
  }
  for (const id of Object.keys(journeys)) if (!entries.some(e => e.id === id)) problems.push(`${id}: journey missing from .uev/features`);
  return { entries, problems };
}

async function load(root) {
  const file = path.join(root, '.uev', 'journeys.mjs');
  need(fs.existsSync(file), 'Missing .uev/journeys.mjs');
  const { app, journeys } = await import(pathToFileURL(file).href);
  need(app && typeof app.start === 'function' && typeof app.doctor === 'function', 'journeys.mjs must export app with start and doctor functions');
  need(journeys && typeof journeys === 'object', 'journeys.mjs must export journeys');
  return { app, journeys, map: readMap(root, journeys) };
}

const projectStore = root => path.join(path.resolve(process.env.UEV_HOME || path.join(os.homedir(), '.uev')), 'acceptance', sha(fs.realpathSync.native(root)).slice(0, 24));
function newRun(root) {
  const run = new Date().toISOString().replace(/[-:]|\.\d+/g, '') + '-' + randomUUID().slice(0, 8);
  const dir = path.join(projectStore(root), run);
  fs.mkdirSync(path.join(dir, 'scratch'), { recursive: true, mode: 0o700 });
  return { run, dir };
}
function collectEvidence(dir) {
  const evidence = Object.create(null);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name === 'report.json') continue;
    const file = path.join(dir, entry.name);
    const stat = fs.lstatSync(file);
    if (stat.isFile() && stat.nlink === 1 && stat.size) evidence[entry.name] = sha(fs.readFileSync(file));
  }
  return evidence;
}
function writeReport(root, { run, dir }, report, evidence = collectEvidence(dir)) {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true });
  fs.writeFileSync(path.join(dir, 'report.json'), json({ run, project: root, head: head.stdout?.trim() || null, finished: new Date().toISOString(), ...report, evidence }) + '\n');
}

// Windows cannot start package-manager .cmd shims directly. Only plain arguments reach cmd.exe.
function resolve(command, args) {
  if (!windows || !/^(npm|npx|pnpm|yarn)$/i.test(command)) return [command, args];
  if (!args.every(a => /^[\w@.,:/\\=+-]+$/.test(a))) throw Error(`On Windows ${command} accepts plain arguments only. Run the underlying program with node instead.`);
  return [process.env.ComSpec || 'cmd.exe', ['/d', '/c', command, ...args]];
}
function kill(child) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  if (windows) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  else try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
}

// Each lifecycle step, journey and individual waitFor attempt owns its commands.
// Async-local scope keeps parallel probes separate from other commands on the same ctx.
const commandScopes = new AsyncLocalStorage();
class UnfinishedExec extends Error {}
async function withCommands(action) {
  const scope = { pending: new Map() };
  try {
    const value = await commandScopes.run(scope, action);
    if (scope.failure) throw scope.failure;
    if (scope.pending.size) throw new UnfinishedExec('Unfinished ctx.exec: await every command before returning');
    return value;
  } finally {
    scope.closed = true;
    if (scope.pending.size) {
      for (const job of scope.pending.values()) if (job.child) kill(job.child);
      await Promise.allSettled(scope.pending.keys());
    }
  }
}

// One isolated app instance and everything it starts.
function session(root, app, { run, dir }) {
  const scratch = path.join(dir, 'scratch');
  const children = new Set(), background = [];
  let counter = 0, closed = false, instance;
  const alive = () => { if (closed) throw Error('The run is already closing'); };
  function start(command, args, { cwd = root, env = {}, stdio }) {
    alive();
    const [file, argv] = resolve(command, args);
    const child = launch(file, argv, { cwd, env: { ...process.env, ...env }, stdio, shell: false, windowsHide: true, detached: !windows });
    children.add(child);
    child.done = new Promise(done => {
      child.once('error', error => { children.delete(child); done({ error }); });
      child.once('close', (code, signal) => { children.delete(child); done({ code, signal }); });
    });
    return child;
  }
  // The API available to start, doctor, reset, stop and every journey.
  function context(label, captures = []) {
    const save = (name, data) => {
      need(/^[\w-][\w.-]*$/.test(name), 'Evidence names use letters, digits, dot, dash and underscore: ' + name);
      const body = typeof data === 'string' || Buffer.isBuffer(data) ? data : json(data);
      if (!body.length) throw Error('Empty evidence: ' + name);
      const file = path.join(dir, `${label}-${++counter}-${name}`);
      fs.writeFileSync(file, body, { flag: 'wx', mode: 0o600 });
      captures.push({ name: path.basename(file), hash: sha(body) });
      return file;
    };
    async function execute(job, command, args = [], { input, timeout = 60000, expectedCode = 0, ...options } = {}) {
      const scope = commandScopes.getStore();
      need(scope && !scope.closed, 'Cannot execute a command after its step ended');
      need(Number.isInteger(expectedCode), 'expectedCode must be an integer');
      const child = start(command, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
      job.child = child;
      const out = [], err = [];
      child.stdout?.on('data', d => out.push(d));
      child.stderr?.on('data', d => err.push(d));
      child.stdin?.on('error', () => {});
      child.stdin?.end(input);
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; kill(child); }, timeout);
      const end = await child.done;
      clearTimeout(timer);
      const result = { code: end.code ?? null, signal: end.signal ?? null, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() };
      save('exec.json', { command, args, cwd: options.cwd ?? root, ...result, expectedCode, timedOut, error: end.error?.message });
      if (end.error) throw Error(`Cannot start ${command}: ${end.error.message}`);
      if (timedOut) throw Error(`${command} exceeded ${timeout} ms`);
      if (result.signal || result.code !== expectedCode)
        throw Error(`${command}: expected exit ${expectedCode}, got ${result.signal ?? result.code}`);
      return result;
    }
    return {
      root, dir, scratch, assert, save, sleep,
      get app() { return instance; },
      get captured() { return captures.length; },
      exec(...args) {
        const scope = commandScopes.getStore();
        const job = {};
        const promise = execute(job, ...args);
        if (scope && !scope.closed) scope.pending.set(promise, job);
        // Observe rejection immediately, even if the caller forgot to await it.
        // Return the original promise so awaited errors still reach the caller.
        promise.then(
          () => scope?.pending.delete(promise),
          error => {
            if (!scope) return;
            scope.pending.delete(promise);
            scope.failure ??= error;
          },
        );
        return promise;
      },
      spawn(command, args = [], options = {}) {
        const log = path.join(dir, `${label}-${++counter}-process.log`);
        const fd = fs.openSync(log, 'wx', 0o600);
        try {
          const child = start(command, args, { ...options, stdio: ['ignore', fd, fd] });
          const item = { pid: child.pid, log, ended: null };
          child.done.then(end => { item.ended = end; });
          background.push(item);
          return item;
        } finally { fs.closeSync(fd); }
      },
      async request(url, { headers = {}, json: payload, body, timeout = 15000, ...options } = {}) {
        alive();
        const sent = payload === undefined ? headers : { 'content-type': 'application/json', ...headers };
        const response = await fetch(url, { ...options, headers: sent, body: payload === undefined ? body : JSON.stringify(payload), signal: AbortSignal.timeout(timeout) });
        const text = await response.text();
        const hide = object => Object.fromEntries(Object.entries(object).map(([k, v]) => [k, /auth|cookie|token|key|secret/i.test(k) ? '[redacted]' : v]));
        const received = Object.fromEntries(response.headers);
        save('http.json', { method: options.method ?? 'GET', url: String(url), headers: hide(sent), body: payload ?? (typeof body === 'string' ? body : undefined), status: response.status, responseHeaders: hide(received), response: text });
        let parsed;
        try { parsed = JSON.parse(text); } catch {}
        return { status: response.status, headers: received, text, json: parsed };
      },
      // Poll until probe returns a truthy value. A dead background process ends the wait early.
      async waitFor(probe, { timeout = 30000, label: what = 'condition' } = {}) {
        const deadline = Date.now() + timeout;
        let last;
        while (Date.now() < deadline) {
          const dead = background.find(p => p.ended);
          if (dead) throw Error(`Process exited while waiting for ${what}. See ${dead.log}`);
          try {
            const value = await withCommands(probe);
            if (value) return value;
          } catch (error) {
            if (error instanceof UnfinishedExec) throw error;
            last = error;
          }
          await sleep(150);
        }
        throw Error(`Timed out waiting for ${what}${last ? ': ' + last.message : ''}`);
      },
      port: () => new Promise((done, fail) => {
        const server = net.createServer().once('error', fail);
        server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => done(port)); });
      }),
    };
  }
  return {
    context, background, scratch,
    async open() {
      instance = await withCommands(() => app.start(context('start')));
      await withCommands(() => app.doctor(context('doctor')));
      return instance;
    },
    async close() {
      const errors = [];
      if (!closed && typeof app.stop === 'function') {
        try { await limit(withCommands(() => app.stop(context('stop'))), 15000, 'stop'); } catch (error) { errors.push(error.message); }
      }
      closed = true;
      const ending = [...children];
      ending.forEach(kill);
      await Promise.race([Promise.all(ending.map(c => c.done)), sleep(5000)]);
      try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { errors.push(error.message); }
      return errors;
    },
  };
}
class StepTimeout extends Error {}
async function limit(promise, ms, label) {
  let timer;
  const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new StepTimeout(`${label} exceeded ${ms} ms`)), ms); });
  try { return await Promise.race([promise, late]); } finally { clearTimeout(timer); }
}
// An interrupted run still stops its processes and leaves a report that is not a pass.
function onInterrupt(close) {
  let once = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
    if (once) return;
    once = true;
    await close();
    process.exit(130);
  });
}
const startLimit = app => app.startTimeout ?? 60000;

async function runJourneys(root, ids) {
  const { app, journeys, map } = await load(root);
  need(!map.problems.length, 'Feature map and journeys disagree:\n' + map.problems.join('\n'));
  const auto = map.entries.filter(e => e.mode === 'auto').map(e => e.id);
  for (const id of ids) need(auto.includes(id), `Not an automated journey: ${id}. Available: ${auto.join(', ') || 'none'}`);
  const selected = ids.length ? auto.filter(id => ids.includes(id)) : auto;
  need(selected.length, 'No automated journeys to run');
  const place = newRun(root);
  const live = session(root, app, place);
  const results = [];
  const note = text => console.log(String(text).split(/\r?\n/).map(line => '#   ' + line).join('\n'));
  const proofs = new Map();
  const report = (extra, evidence) => {
    const attempted = new Set(results.map(r => r.id));
    const notRun = map.entries.map(e => e.id).filter(id => !attempted.has(id));
    writeReport(root, place, { results, notRun, ...extra }, evidence);
  };
  onInterrupt(async () => report({ passed: false, interrupted: true, cleanup: await live.close() }));
  console.log('TAP version 13');
  let fatal;
  try { await limit(live.open(), startLimit(app), 'start and doctor'); }
  catch (error) { fatal = 'App did not become usable: ' + error.message; }
  if (!fatal) for (const id of selected) {
    const captures = [];
    const ctx = live.context(id, captures);
    let error, stuck;
    try {
      if (app.reset) await limit(withCommands(() => app.reset(ctx)), app.timeout ?? 60000, 'reset');
      const before = captures.length;
      await limit(withCommands(() => journeys[id](ctx)), app.timeout ?? 60000, id);
      if (captures.length === before) throw Error('No evidence captured. Use ctx.exec, ctx.request or ctx.save.');
      proofs.set(id, captures.slice(before));
    } catch (caught) { error = caught.message || String(caught); stuck = caught instanceof StepTimeout; }
    results.push({ id, status: error ? 'failed' : 'passed', error, stuck });
    if (stuck) break;
  }
  const cleanup = await live.close();
  // A later journey or app.stop can invalidate earlier proof. Emit TAP only after rechecking.
  const evidence = collectEvidence(place.dir);
  for (const [index, result] of results.entries()) {
    const missing = proofs.get(result.id)?.find(p => evidence[p.name] !== p.hash);
    if (missing) {
      result.status = 'failed';
      result.error = 'Missing or changed evidence: ' + missing.name;
    }
    console.log(`${result.error ? 'not ok' : 'ok'} ${index + 1} - ${result.id}`);
    if (result.error) note(result.error);
  }
  if (!fatal) for (let i = results.length; i < selected.length; i++)
    console.log(`ok ${i + 1} - ${selected[i]} # SKIP earlier journey timed out`);
  const passed = !fatal && !cleanup.length && results.length === selected.length && results.every(r => r.status === 'passed');
  report({ passed, fatal, cleanup }, evidence);
  if (fatal) console.log('Bail out! ' + fatal.replace(/\s+/g, ' '));
  else console.log('1..' + selected.length);
  if (cleanup.length) console.error('Cleanup failed: ' + cleanup.join('; '));
  const manual = map.entries.filter(e => e.mode === 'manual').map(e => e.id);
  if (manual.length) note('manual, not covered here: ' + manual.join(', '));
  note('evidence: ' + place.dir);
  return passed ? 0 : 1;
}

async function doctor(root) {
  const { app } = await load(root);
  const place = newRun(root), live = session(root, app, place);
  onInterrupt(() => live.close());
  let error;
  try { await limit(live.open(), startLimit(app), 'start and doctor'); } catch (caught) { error = caught.message; }
  const cleanup = await live.close();
  console.log(json({ ok: !error && !cleanup.length, error, cleanup, evidence: place.dir }));
  return error || cleanup.length ? 1 : 0;
}

async function up(root) {
  const { app } = await load(root);
  const place = newRun(root), live = session(root, app, place);
  let asked = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { asked = true; });
  let error;
  try {
    const instance = await limit(live.open(), startLimit(app), 'start and doctor');
    fs.writeFileSync(path.join(place.dir, 'up.json'), json({ pid: process.pid, children: live.background.map(p => p.pid) }));
    console.log(json({ run: place.run, dir: place.dir, app: instance, stop: 'node .uev/control.mjs down ' + place.run }));
    while (!asked && !fs.existsSync(path.join(place.dir, 'stop'))) {
      const dead = live.background.find(p => p.ended);
      if (dead) throw Error('App process exited. See ' + dead.log);
      await sleep(300);
    }
  } catch (caught) { error = caught.message; }
  const cleanup = await live.close();
  fs.writeFileSync(path.join(place.dir, 'stopped.json'), json({ error, cleanup }));
  if (error) console.error(error);
  return error || cleanup.length ? 1 : 0;
}

async function down(root, run) {
  need(/^\d{8}T\d{6}Z-[a-f0-9]{8}$/.test(run || ''), 'Usage: down RUN');
  const dir = path.join(projectStore(root), run), stopped = path.join(dir, 'stopped.json');
  need(fs.existsSync(path.join(dir, 'up.json')), 'No app was started by up in this run: ' + run);
  const { pid, children } = JSON.parse(fs.readFileSync(path.join(dir, 'up.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'stop'), '');
  for (let i = 0; i < 150 && !fs.existsSync(stopped); i++) {
    try { process.kill(pid, 0); } catch {
      await sleep(300);
      if (fs.existsSync(stopped)) break;
      throw Error(`The up process is gone without cleaning up. Check these process IDs yourself before stopping them: ${children.join(', ')}`);
    }
    await sleep(200);
  }
  if (!fs.existsSync(stopped)) throw Error('The app did not stop within 30 seconds');
  const result = JSON.parse(fs.readFileSync(stopped, 'utf8'));
  console.log(json(result));
  return result.error || result.cleanup.length ? 1 : 0;
}

async function record(root, [id, status, actual, ...files]) {
  need(['pass', 'fail', 'blocked'].includes(status) && actual?.trim(), 'Usage: record ID pass|fail|blocked "actual result" [evidence-file ...]');
  const { map } = await load(root);
  const entry = map.entries.find(e => e.id === id);
  need(entry, 'ID not in .uev/features: ' + id);
  need(entry.mode === 'manual', `${id} is automated. Use: run ${id}`);
  need(status !== 'pass' || files.length, 'A pass needs at least one evidence file');
  for (const file of files) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    need(stat?.isFile() && stat.size, 'Missing, empty or linked evidence: ' + file);
  }
  const place = newRun(root);
  files.forEach((file, i) => fs.copyFileSync(file, path.join(place.dir, `${i + 1}-${path.basename(file)}`), fs.constants.COPYFILE_EXCL));
  fs.rmdirSync(path.join(place.dir, 'scratch'));
  writeReport(root, place, { passed: status === 'pass', results: [{ id, status, expected: entry.expected, actual }] });
  console.log(json({ id, status, evidence: place.dir }));
  return 0;
}

async function main([command, ...args]) {
  if (!command || command === 'help' || command === '--help') { console.log(HELP); return 0; }
  if (command === 'init') { console.log(json(init())); return 0; }
  const root = projectRoot();
  if (command === 'list') {
    const { map } = await load(root);
    console.log(json(map));
    return map.problems.length ? 1 : 0;
  }
  if (command === 'run') return runJourneys(root, args);
  if (command === 'doctor') return doctor(root);
  if (command === 'up') return up(root);
  if (command === 'down') return down(root, args[0]);
  if (command === 'record') return record(root, args);
  throw new Usage(`Unknown command: ${command}\n${HELP}`);
}

let code;
try { code = await main(process.argv.slice(2)); }
catch (error) { console.error(error instanceof Usage ? error.message : error.stack); code = error instanceof Usage ? 2 : 1; }
process.stdout.write('', () => process.exit(code));
