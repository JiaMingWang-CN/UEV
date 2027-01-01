'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const source = path.resolve(__dirname, '../skills/acceptance/scripts/control.mjs');
const checker = path.resolve(__dirname, '../skills/verify/scripts/check.cjs');

const SERVER = `
const http = require('http'), fs = require('fs'), path = require('path');
const file = path.join(process.env.DATA_DIR, 'notes.json');
const read = () => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : [];
http.createServer((req, res) => {
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.url === '/health') return send(200, { ok: true });
  if (req.method === 'GET') return send(200, read());
  let raw = '';
  req.on('data', d => raw += d).on('end', () => {
    const { title } = JSON.parse(raw);
    if (!title.trim()) return send(400, { error: 'blank' });
    if (!process.env.LOSE_WRITES) fs.writeFileSync(file, JSON.stringify([...read(), { title }]));
    send(201, { title });
  });
}).listen(process.env.PORT, '127.0.0.1');
`;
const JOURNEYS = `
export const app = {
  timeout: 3000,
  async start(ctx) {
    const port = await ctx.port();
    const proc = ctx.spawn(process.execPath, ['server.cjs'], { env: { PORT: String(port), DATA_DIR: ctx.scratch } });
    const url = 'http://127.0.0.1:' + port;
    await ctx.waitFor(async () => (await fetch(url + '/health')).ok, { label: 'health' });
    return { url, pid: proc.pid };
  },
  async doctor(ctx) { ctx.assert.equal((await ctx.request(ctx.app.url + '/health')).status, 200); },
};
export const journeys = {
  'note-create': async ctx => {
    const made = await ctx.request(ctx.app.url + '/notes', { method: 'POST', headers: { authorization: 'Bearer hidden-value' }, json: { title: 'review-42' } });
    ctx.assert.equal(made.status, 201);
    const all = await ctx.request(ctx.app.url + '/notes');
    ctx.assert.equal(all.json.filter(n => n.title === 'review-42').length, 1, 'note must be stored once');
  },
  'note-blank': async ctx => {
    ctx.assert.equal((await ctx.request(ctx.app.url + '/notes', { method: 'POST', json: { title: ' ' } })).status, 400);
  },
  /*MORE*/
};
`;
const MAP = `# Notes

## Sub-features

- \`note-create\` (auto) The list shows the saved note once.
- \`note-blank\` (auto) A blank title is rejected.
- \`note-web\` (manual) The note is visible after a reload.
<!--MORE-->

## Gotchas

- \`n\` types a letter inside a field.
`;

function setup(t, { more = '', map = '' } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'uev control '));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const cwd = path.join(base, 'project');
  fs.mkdirSync(cwd);
  const env = { ...process.env, UEV_HOME: path.join(base, 'state') };
  delete env.NODE_TEST_CONTEXT;
  const call = (file, code, ...args) => {
    const r = spawnSync(process.execPath, [file, ...args], { cwd, env, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, code, r.stdout + r.stderr);
    return r.stdout + r.stderr;
  };
  call(source, 0, 'init');
  const control = path.join(cwd, '.uev', 'control.mjs');
  fs.writeFileSync(path.join(cwd, 'server.cjs'), SERVER);
  fs.writeFileSync(path.join(cwd, '.uev', 'journeys.mjs'), JOURNEYS.replace('/*MORE*/', more));
  fs.writeFileSync(path.join(cwd, '.uev', 'features', 'notes.md'), MAP.replace('<!--MORE-->', map));
  const reports = () => {
    const store = path.join(env.UEV_HOME, 'acceptance');
    return fs.readdirSync(store).flatMap(p => fs.readdirSync(path.join(store, p)).map(r => path.join(store, p, r)))
      .filter(dir => fs.existsSync(path.join(dir, 'report.json')))
      .map(dir => ({ dir, ...JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8')) }));
  };
  return { base, cwd, env, control, call, reports, invoke: (code, ...args) => call(control, code, ...args) };
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('init keeps project journeys, refreshes the runner and refuses links', t => {
  const { cwd, control, call } = setup(t);
  fs.writeFileSync(control, 'old runner');
  const kept = fs.readFileSync(path.join(cwd, '.uev', 'journeys.mjs'), 'utf8');
  assert.match(call(source, 0, 'init'), /"kept"/);
  assert.equal(fs.readFileSync(control, 'utf8'), fs.readFileSync(source, 'utf8'));
  assert.equal(fs.readFileSync(path.join(cwd, '.uev', 'journeys.mjs'), 'utf8'), kept);
  call(source, 2, 'list');
  const features = path.join(cwd, '.uev', 'features'), elsewhere = path.join(cwd, 'elsewhere');
  fs.renameSync(features, elsewhere);
  fs.symlinkSync(elsewhere, features, process.platform === 'win32' ? 'junction' : 'dir');
  assert.match(call(source, 2, 'init'), /link/);
});

test('init refuses hard-linked files before replacing either project file', t => {
  const { base, cwd, control, call } = setup(t);
  const outside = path.join(base, 'keep.txt');
  fs.writeFileSync(outside, 'keep');
  fs.unlinkSync(control);
  fs.linkSync(outside, control);
  assert.match(call(source, 2, 'init'), /link/);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep');
  fs.unlinkSync(control);
  fs.writeFileSync(control, 'old');
  const journeys = path.join(cwd, '.uev', 'journeys.mjs');
  fs.unlinkSync(journeys);
  fs.linkSync(outside, journeys);
  assert.match(call(source, 2, 'init'), /link/);
  assert.equal(fs.readFileSync(control, 'utf8'), 'old');
});

test('The untouched starter cannot pass', t => {
  const { cwd, invoke } = setup(t);
  fs.copyFileSync(path.resolve(__dirname, '../skills/acceptance/assets/journeys.mjs'), path.join(cwd, '.uev', 'journeys.mjs'));
  invoke(1, 'list');
  invoke(2, 'run');
  assert.match(invoke(1, 'doctor'), /Describe how to start/);
});

test('The shipped feature example follows the enforced format', t => {
  const { cwd, invoke } = setup(t);
  fs.copyFileSync(path.resolve(__dirname, '../skills/acceptance/references/feature-example.md'), path.join(cwd, '.uev', 'features', 'notes.md'));
  const { entries, problems } = JSON.parse(invoke(1, 'list'));
  assert.equal(entries.length, 4);
  assert.ok(problems.every(p => /no such journey|journey missing/.test(p)), problems.join('\n'));
});

test('Map and journeys must agree before anything runs', t => {
  const { invoke } = setup(t, { more: `'note-extra': async () => {},`, map: '- `note-gone` (auto) Gone.\n- `note-web` (manual) Again.\n- no id here' });
  const { problems } = JSON.parse(invoke(1, 'list'));
  for (const pattern of [/note-extra: journey missing/, /note-gone: marked auto/, /duplicate ID note-web/, /got: - no id here/])
    assert.ok(problems.some(p => pattern.test(p)), String(pattern));
  assert.match(invoke(2, 'run'), /disagree/);
});

test('A real run passes the UEV checker, keeps redacted evidence and removes scratch data', t => {
  const { cwd, call, invoke, reports } = setup(t);
  spawnSync('git', ['init', '-q'], { cwd });
  assert.match(call(checker, 0, 'run', '--', process.execPath, '.uev/control.mjs', 'run'), /2 项/);
  const [report] = reports();
  assert.equal(report.passed, true);
  assert.deepEqual(report.notRun, ['note-web']);
  assert.ok(!fs.existsSync(path.join(report.dir, 'scratch')));
  const files = Object.keys(report.evidence).filter(f => f.endsWith('http.json'));
  const text = files.map(f => fs.readFileSync(path.join(report.dir, f), 'utf8')).join('');
  assert.match(text, /review-42/);
  assert.doesNotMatch(text, /hidden-value/);
  assert.match(invoke(0, 'run', 'note-blank'), /1\.\.1\n/);
  invoke(2, 'run', 'note-web');
  invoke(2, 'run', 'missing');
});

test('A success response without the stored effect fails', t => {
  const { env, invoke, reports } = setup(t);
  env.LOSE_WRITES = '1';
  const out = invoke(1, 'run');
  assert.match(out, /^not ok 1 - note-create$/m);
  assert.match(out, /note must be stored once/);
  assert.match(out, /^ok 2 - note-blank$/m);
  assert.equal(reports()[0].passed, false);
});

test('Evidence must survive later journeys intact before TAP or report can pass', t => {
  const { invoke, reports } = setup(t, {
    map: '- `removed` (auto) Removed.\n- `changed` (auto) Changed.\n- `later` (auto) Later.',
    more: `
      removed: async ctx => {
        const fs = await import('node:fs');
        fs.unlinkSync(ctx.save('gone.txt', 'proof'));
        ctx.save('another.txt', 'present');
      },
      changed: async ctx => { ctx.app.proof = ctx.save('proof.txt', 'good'); },
      later: async ctx => {
        (await import('node:fs')).writeFileSync(ctx.app.proof, 'oops');
        ctx.save('proof.txt', 'ok');
      },`,
  });
  const out = invoke(1, 'run', 'removed', 'changed', 'later');
  assert.match(out, /^not ok 1 - removed$/m);
  assert.match(out, /^not ok 2 - changed$/m);
  assert.match(out, /^ok 3 - later$/m);
  const [report] = reports();
  assert.equal(report.passed, false);
  assert.deepEqual(report.results.map(r => r.status), ['failed', 'failed', 'passed']);
});

test('exec checks the declared exit code, including negative tests and swallowed errors', t => {
  const { invoke, reports } = setup(t, {
    map: '- `bad` (auto) Bad.\n- `negative` (auto) Negative.\n- `wrong` (auto) Wrong.\n- `caught` (auto) Caught.',
    more: `
      bad: async ctx => { await ctx.exec(process.execPath, ['-e','process.exit(9)']); },
      negative: async ctx => { await ctx.exec(process.execPath, ['-e','process.exit(9)'], { expectedCode: 9 }); },
      wrong: async ctx => { await ctx.exec(process.execPath, ['-e','process.exit(0)'], { expectedCode: 9 }); },
      caught: async ctx => { try { await ctx.exec(process.execPath, ['-e','process.exit(9)']); } catch {} },`,
  });
  const out = invoke(1, 'run', 'bad', 'negative', 'wrong', 'caught');
  assert.match(out, /^ok 2 - negative$/m);
  const [report] = reports();
  assert.deepEqual(report.results.map(r => r.status), ['failed','passed','failed','failed']);
  assert.equal(Object.keys(report.evidence).filter(f => f.endsWith('-exec.json')).length, 4);
});

test('start and journey probes can fail once, then succeed without poisoning later commands', t => {
  const probe = `
    let attempts = 0;
    await ctx.waitFor(async () => {
      const r = await ctx.exec(process.execPath, ['-e', ++attempts === 1 ? 'process.exit(7)' : 'console.log(42)']);
      return r.stdout.trim() === '42';
    }, {timeout: 1800, label: 'ready'});
    ctx.assert.equal(attempts, 2);
    await ctx.exec(process.execPath, ['-e', 'process.exit(0)']);
  `;
  const { cwd, invoke, reports } = setup(t, {
    map: '- `probe` (auto) Probe.',
    more: `probe: async ctx => { ${probe} },`,
  });
  const file = path.join(cwd, '.uev', 'journeys.mjs');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('const port =', probe + 'const port ='));
  invoke(0, 'run', 'probe');
  const [report] = reports();
  assert.equal(report.passed, true);
  for (const label of ['start', 'probe']) {
    const codes = Object.keys(report.evidence).filter(f => f.startsWith(label+'-') && f.endsWith('-exec.json'))
      .map(f => JSON.parse(fs.readFileSync(path.join(report.dir, f))).code);
    assert.deepEqual(codes.sort(), [0,0,7]);
  }
});

test('A caught mismatch still fails its journey but cannot change another command result', t => {
  const { invoke, reports } = setup(t, {
    map: '- `independent` (auto) Independent.',
    more: `independent: async ctx => {
      try { await ctx.exec(process.execPath, ['-e','process.exit(8)']); } catch {}
      const r = await ctx.exec(process.execPath, ['-e','console.log(42)']);
      ctx.save('recovered.txt', r.stdout);
    },`,
  });
  invoke(1, 'run', 'independent');
  const [report] = reports();
  assert.match(report.results[0].error, /got 8/);
  const log = Object.keys(report.evidence).find(f => f.endsWith('recovered.txt'));
  assert.ok(log);
  assert.equal(fs.readFileSync(path.join(report.dir, log),'utf8').trim(),'42');
});

test('Forgotten exec promises fail their own journey, get reaped and leave a report', t => {
  const { invoke, reports } = setup(t, {
    map: '- `pending` (auto) Pending.\n- `rejected` (auto) Rejected.\n- `last` (auto) Last.',
    more: `
      pending: async ctx => {
        ctx.exec(process.execPath, ['-e','setTimeout(()=>process.exit(9), 30000)']);
        ctx.save('extra.txt', 'unrelated proof');
      },
      rejected: async ctx => {
        ctx.exec(process.execPath, ['-e','process.exit(5)']);
        await ctx.sleep(450);
      },
      last: async ctx => { await ctx.exec(process.execPath, ['-e','process.exit(0)']); },`,
  });
  const out = invoke(1, 'run', 'pending', 'rejected', 'last');
  assert.match(out, /unfinished ctx\.exec/i);
  const [report] = reports();
  assert.deepEqual(report.results.map(r => r.status), ['failed','failed','passed']);
  assert.match(report.results[1].error, /got 5|unfinished ctx\.exec/i);
  assert.equal(Object.keys(report.evidence).filter(f => f.endsWith('-exec.json')).length, 3);
  assert.deepEqual(report.cleanup, []);
  assert.ok(!fs.existsSync(path.join(report.dir, 'scratch')));
});

test('An unfinished probe is a driver error, not a reason to silently retry', t => {
  const { invoke, reports } = setup(t, {
    map: '- `unfinished` (auto) Unfinished.',
    more: `unfinished: async ctx => {
      let first = true;
      await ctx.waitFor(() => {
        if (first) ctx.exec(process.execPath, ['-e', 'setTimeout(()=>{},30000)']);
        first = false;
        return true;
      });
    },`,
  });
  assert.match(invoke(1, 'run', 'unfinished'), /Unfinished ctx\.exec/);
  assert.equal(reports()[0].results[0].status, 'failed');
});

test('A terminated command timeout does not skip the next journey', t => {
  const { invoke, reports } = setup(t, {
    map: '- `slow` (auto) Slow.\n- `next` (auto) Next.',
    more: `
      slow: async ctx => { await ctx.exec(process.execPath, ['-e','setTimeout(()=>{},30000)'], {timeout:100}); },
      next: async ctx => { ctx.save('done.txt', 'completed'); },`,
  });
  const out = invoke(1, 'run', 'slow', 'next');
  assert.match(out, /exceeded 100 ms/);
  assert.match(out, /^ok 2 - next$/m);
  const [report] = reports();
  assert.deepEqual(report.results.map(r => r.status), ['failed','passed']);
  assert.ok(!report.notRun.includes('next'));
  const log = Object.keys(report.evidence).find(f => f.endsWith('-exec.json'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(report.dir, log))).timedOut, true);
});

test('Missing evidence and hangs cannot pass; later journeys are not run', t => {
  const { invoke, reports } = setup(t, {
    more: `'note-silent': async () => {}, 'note-hang': ctx => ctx.sleep(60000), 'note-last': async ctx => { ctx.save('x.txt', 'x'); },`,
    map: '- `note-silent` (auto) Silent.\n- `note-hang` (auto) Hang.\n- `note-last` (auto) Last.',
  });
  const out = invoke(1, 'run');
  assert.match(out, /not ok 3 - note-silent\n#\s+No evidence/);
  assert.match(out, /not ok 4 - note-hang\n#\s+note-hang exceeded/);
  assert.match(out, /^ok 5 - note-last # SKIP .*timed out/m);
  const [report] = reports();
  assert.equal(report.passed, false);
  assert.deepEqual(report.notRun.sort(), ['note-last', 'note-web']);
  assert.ok(!report.results.some(r => r.id === 'note-last'));
  assert.ok(!Object.keys(report.evidence).some(k => k.startsWith('note-last-')));
});

test('An app that dies at startup fails quickly with its log', t => {
  const { cwd, invoke, reports } = setup(t);
  fs.writeFileSync(path.join(cwd, 'server.cjs'), 'process.exit(3)');
  const begun = Date.now();
  assert.match(invoke(1, 'run'), /Bail out! .*Process exited while waiting for health/);
  assert.ok(Date.now() - begun < 20000);
  assert.deepEqual(reports()[0].notRun, ['note-create','note-blank','note-web']);
});

test('up keeps the app alive for manual driving and down stops it', async t => {
  const { cwd, env, control, invoke } = setup(t);
  const child = spawn(process.execPath, [control, 'up'], { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = new Promise(done => child.once('close', done));
  let out = '';
  const ready = await new Promise((done, fail) => {
    child.stdout.on('data', d => { out += d; try { done(JSON.parse(out)); } catch {} });
    child.once('close', () => fail(Error('up ended early: ' + out)));
  });
  assert.equal((await fetch(ready.app.url + '/health')).status, 200);
  invoke(0, 'down', ready.run);
  assert.equal(await closed, 0);
  assert.equal(alive(ready.app.pid), false);
  assert.ok(!fs.existsSync(path.join(ready.dir, 'scratch')));
  invoke(2, 'down', '../other');
});

test('Manual verdicts need a mapped manual ID and real evidence', t => {
  const { base, invoke, reports } = setup(t);
  const shot = path.join(base, 'shot.png'), empty = path.join(base, 'empty.png');
  fs.writeFileSync(shot, 'image bytes');
  fs.writeFileSync(empty, '');
  invoke(2, 'record', 'note-web', 'pass', 'visible');
  invoke(2, 'record', 'note-web', 'pass', 'visible', empty);
  invoke(2, 'record', 'note-create', 'pass', 'visible', shot);
  invoke(2, 'record', 'unknown', 'blocked', 'none');
  invoke(0, 'record', 'note-web', 'pass', 'visible after reload', shot);
  invoke(0, 'record', 'note-web', 'blocked', 'no browser');
  const all = reports();
  assert.deepEqual(all.map(r => r.passed).sort(), [false, true]);
  assert.ok(all.find(r => r.passed).evidence['1-shot.png']);
});
