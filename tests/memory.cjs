'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const memory = require('../skills/understand/scripts/memory.cjs');
const { recall } = require('../skills/execute/scripts/recall.cjs');
const cli = require.resolve('../skills/understand/scripts/memory.cjs');
const gate = require.resolve('../hooks/gate.cjs');
const doc = (name, body = 'Body not injected', description = 'When building') =>
  '---\nname: '+name+'\ndescription: '+description+'\n---\n'+body;
function workspace(t) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'uev-memory-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, UEV_HOME: path.join(dir, 'state') };
  for (const k of ['GIT_DIR','GIT_INDEX_FILE','GIT_WORK_TREE','GIT_COMMON_DIR']) delete env[k];
  const root = path.join(dir, 'project');
  fs.mkdirSync(root);
  function run(args, input, expected = 0) {
    const r = spawnSync(process.execPath, args, { cwd: root, input, encoding: 'utf8', env });
    assert.equal(r.status, expected, r.stderr + r.stdout);
    return expected ? r.stderr : JSON.parse(r.stdout || '{}');
  }
  return { root, dir, run, env };
}
function put(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
test('List never initializes memory. Writes validate scope, limits and reviewed revisions', t => {
  const { root, run } = workspace(t);
  assert.equal(run([cli,'list']).state, 'absent');
  assert.equal(fs.existsSync(path.join(root,'memory')), false);
  for (const [name, raw] of [['../x',doc('x')],['build',doc('other')],['build',doc('build','x'.repeat(1801))],
    ['build',doc('build','ok','x'.repeat(161))]]) run([cli,'create', name], raw, 1);
  const { topics: [v1] } = run([cli,'create','build'], doc('build'));
  const { topics: [v2] } = run([cli,'update','build',v1.revision], doc('build','Updated'));
  assert.match(run([cli,'delete','build',v1.revision], undefined, 1), /changed/);
  assert.match(run([cli,'update','build',v1.revision], doc('build'), 1), /changed/);
  assert.equal(run([cli,'delete','build',v2.revision]).state, 'empty');
});
test('An oversized topic is visible for revision-checked repair only', t => {
  const { root, run } = workspace(t);
  const file = path.join(root,'memory','build','MEMORY.md');
  const large = doc('build','文'.repeat(1801),'hidden description');
  put(file,large);
  const {state,topics,issues:[issue]} = run([cli,'list']);
  assert.equal(state,'enabled');
  assert.deepEqual(topics,[]);
  assert.match(issue.revision,/^[a-f0-9]{64}$/);
  assert.match(memory.context(root),/over limit: build/);
  assert.doesNotMatch(memory.context(root),/hidden description/);
  run([cli,'delete','build',issue.revision],undefined,1);
  run([cli,'update','build',issue.revision],large,1);
  assert.equal(fs.readFileSync(file,'utf8'),large);
  put(file,large+'!');
  assert.match(run([cli,'update','build',issue.revision],doc('build'),1),/changed/);
  put(path.join(root,'memory','web','MEMORY.md'),doc('web'));
  assert.match(memory.context(root),/Skipped memory entries: 1.*\n.*\n.*"web"/);
  const current = run([cli,'list']).issues[0];
  const repaired = run([cli,'update','build',current.revision],doc('build','文'.repeat(1800)));
  assert.deepEqual(repaired.issues,[]);
  assert.equal(repaired.topics.length,2);
  assert.doesNotMatch(memory.context(root),/Skipped/);
});
test('Broken metadata and files beyond the byte limit cannot use the repair path', t => {
  const { root } = workspace(t);
  put(path.join(root,'memory','build','MEMORY.md'),doc('build'));
  for (const raw of [doc('wrong','x'.repeat(1801)),doc('bad','x'.repeat(16384)),doc('bad',' ')]) {
    put(path.join(root,'memory','bad','MEMORY.md'),raw);
    assert.equal(memory.inspect(root).issues[0].revision,undefined);
    assert.throws(()=>memory.change(root,'update','bad',undefined,doc('bad')),/changed/);
  }
});
test('Leave unrelated folders, linked topics and references untouched', t => {
  const { root, dir } = workspace(t);
  put(path.join(root,'memory','notes.txt'),'unrelated');
  fs.symlinkSync(dir, path.join(root,'memory','linked'), 'junction');
  assert.match(memory.context(root), /Leave it untouched/);
  assert.throws(() => memory.change(root,'create','build',null,doc('build')), /Unrecognized/);
  put(path.join(root,'memory','build','MEMORY.md'),doc('build'));
  put(path.join(root,'memory','build','references','notes.md'),'detail');
  const { topics, issues } = memory.inspect(root);
  assert.equal(issues.length, 2);
  assert.throws(() => memory.change(root,'delete','build',topics[0].revision), /supporting/);
});
test('Summary budget is bounded, including subdirectory startup', t => {
  const { root } = workspace(t);
  assert.equal(spawnSync('git',['init','-q',root]).status,0);
  for (let i = 0; i < 55; i++) put(path.join(root,'memory','rule-'+i,'MEMORY.md'),doc('rule-'+i,'secret','测试'.repeat(60)));
  const text = memory.context(path.join(root,'memory'));
  assert.ok(Buffer.byteLength(text) <= 4096);
  assert.match(text,/More topics/);
  assert.doesNotMatch(text,/secret/);
});
for (const host of ['claude','agy']) {
  test(host+' loads memory for reference without prompting for maintenance', t => {
    const { root, run } = workspace(t);
    const agy = host === 'agy';
    const hook = (event, extra) => run([gate], JSON.stringify({ cwd:root, ...extra,
      ...(agy ? { hookEventName:event, conversationId:'a' } : { hook_event_name:event, session_id:'a' }) }));
    const begin = text => agy ? hook('PreInvocation',{lastUserInput:text}) : hook('UserPromptSubmit',{prompt:text});
    const decision = '项目决定使用本地验证';
    const start = JSON.stringify(hook('SessionStart'));
    assert.match(start, /Project memory is enabled/);
    assert.doesNotMatch(start, /silently review project memory|memory\.cjs init|first project-memory summary/);
    begin(decision);
    assert.deepEqual(hook('Stop'), agy ? {decision:'allow'} : {});
    assert.equal(fs.existsSync(path.join(root,'memory')),false);
    memory.change(root, 'create','build',null,doc('build'));
    const text = JSON.stringify(hook('SessionStart'));
    assert.match(text,/When building/);
    assert.doesNotMatch(text,/Body not injected|silently review project memory|append a short proposal/);
    for (const prompt of ['fix typo', '同意，就这么做', '/understand', decision]) {
      begin(prompt);
      assert.deepEqual(hook('Stop', {last_assistant_message:'任务已完成'}), agy ? {decision:'allow'} : {});
    }
  });
}
test('Bound Stop skips only topic documents, even with pre-existing dirty code', t => {
  const { root, run, env } = workspace(t);
  delete env.NODE_TEST_CONTEXT; // The bound runner starts its own node:test process.
  assert.equal(spawnSync('git',['init','-q',root]).status,0);
  put(path.join(root,'app.js'),'existing');
  put(path.join(root,'case.cjs'),"require('node:test')('app',()=>{})");
  const checker = require.resolve('../skills/verify/scripts/check.cjs');
  const bind = spawnSync(process.execPath,[checker,'bind','--',process.execPath,'--test','--test-reporter=tap','case.cjs'],
    {cwd:root,env});
  assert.equal(bind.status,0,bind.stderr.toString());
  const hook = event => run([gate],JSON.stringify({cwd:root,hook_event_name:event,session_id:'bound'}));
  const turn = change => { hook('UserPromptSubmit'); change(); return hook('Stop'); };
  const file = path.join(root,'memory','test','MEMORY.md');
  assert.deepEqual(turn(()=>put(file,doc('test'))),{});
  assert.deepEqual(turn(()=>put(file,doc('test','updated'))),{});
  assert.match(turn(()=>{put(file,doc('test','mixed'));put(path.join(root,'app.js'),'changed');}).systemMessage,/已登记检查通过/);
  assert.deepEqual(turn(()=>fs.unlinkSync(file)),{});
  for (const name of ['memory/build/run.js','memory/build/references/MEMORY.md','memory/Bad/MEMORY.md'])
    assert.match(turn(()=>put(path.join(root,name),'other')).systemMessage,/已登记检查通过/);
});
test('Verification failures take priority over reminders', t => {
  const { root, run } = workspace(t);
  assert.equal(spawnSync('git',['init','-q',root]).status,0);
  memory.change(root,'create','build',null,doc('build'));
  const hook = event => run([gate],JSON.stringify({cwd:root,hook_event_name:event,session_id:'x',prompt:'项目决定采用离线构建'}));
  hook('UserPromptSubmit');
  put(path.join(root,'x.js'),'broken');
  assert.match(hook('Stop').reason,/未通过/);
  fs.unlinkSync(path.join(root,'x.js'));
  assert.deepEqual(hook('Stop'), {});
  hook('UserPromptSubmit');
  put(path.join(root,'x.js'),'still broken');
  for (let i = 0; i < 2; i++) assert.doesNotMatch(hook('Stop').reason,/Check only project memory/);
  const last = hook('Stop');
  assert.equal(last.decision, undefined);
  assert.match(last.systemMessage,/终止自动重试/);
  assert.doesNotMatch(JSON.stringify(last), /Check only project memory/);
});
test('Project memory is on without directory and init creates it on first summary', t => {
  const { root, run } = workspace(t);
  assert.match(memory.context(root), /Project memory is enabled/);
  assert.match(memory.context(root), /not created yet/);
  assert.doesNotMatch(memory.context(root), /memory\.cjs init|first project-memory summary/);
  assert.equal(run([cli,'list']).state, 'absent');
  assert.equal(fs.existsSync(path.join(root,'memory')), false);
  assert.equal(run([cli,'init']).state, 'empty');
  assert.equal(fs.existsSync(path.join(root,'memory')), true);
  assert.match(memory.context(root), /no topics yet/);
  assert.equal(run([cli,'init']).state, 'empty');
});
for (const kind of ['placeholder', 'file']) {
  test('Memory status stays visible without writing over a ' + kind, t => {
    const { root, run } = workspace(t);
    const dir = path.join(root, 'memory');
    const existing = kind === 'file' ? dir : path.join(dir, '.gitkeep');
    put(existing, 'original');
    const hook = event => run([gate], JSON.stringify({cwd:root, hook_event_name:event, session_id:'conflict'}));
    assert.match(JSON.stringify(hook('SessionStart')), /Project memory is enabled.*Leave it untouched/);
    hook('UserPromptSubmit');
    assert.doesNotMatch(JSON.stringify(hook('SessionStart')), /silently review project memory|memory\.cjs init/);
    assert.deepEqual(hook('Stop'), {});
    run([cli,'init'], undefined, 1);
    run([cli,'create','build'], doc('build'), 1);
    assert.equal(fs.readFileSync(existing,'utf8'), 'original');
    if (kind === 'placeholder') assert.deepEqual(fs.readdirSync(dir), ['.gitkeep']);
  });
}
test('init leaves foreign memory directories untouched', t => {
  const { root, run } = workspace(t);
  put(path.join(root,'memory','notes.txt'), 'unrelated');
  assert.match(memory.context(root), /Project memory is enabled.*Leave it untouched/);
  run([cli,'init'], undefined, 1);
  assert.equal(fs.readFileSync(path.join(root,'memory','notes.txt'), 'utf8'), 'unrelated');
});
test('Claude recall filters project slug collisions, sidechains and tool results', t => {
  const { root, dir } = workspace(t);
  const slug = root.replace(/[^a-zA-Z0-9]/g,'-');
  const row = {cwd:root,type:'user',message:{content:'why rollback?'}};
  put(path.join(dir,'.claude','projects',slug,'a.jsonl'),
    [row,{...row,cwd:dir},{...row,isSidechain:true},{...row,message:{content:[{type:'tool_result',text:'rollback'}]}}].map(x => JSON.stringify(x)).join('\n'));
  assert.deepEqual(recall('claude',root,'rollback',dir).matches.map(m=>m.line),[1]);
});
test('DSH recall verifies the header and only includes visible text', t => {
  const z = require('node:zlib');
  if (!z.zstdCompressSync) return t.skip('No native zstd');
  const { root, dir } = workspace(t);
  const slug = '--'+root.replace(/[^a-zA-Z0-9]+/g,'-').replace(/^-|-$/g,'')+'--';
  for (const cwd of [dir,root]) {
    const data = [{type:'session',cwd},{type:'assistant/message',data:{message:{content:[
      {type:'reasoning',text:'private'}, {type:'text',text:'rollback rejected'}]}}}];
    put(path.join(dir,'.dsh','sessions',slug,'session-'+path.basename(cwd),'session.v4.jsonl.zstd'),
      z.zstdCompressSync(Buffer.from(data.map(x=>JSON.stringify(x)).join('\n'))));
  }
  assert.deepEqual(recall('dsh',root,'rollback',dir).matches.map(m=>m.excerpt),['rollback rejected']);
});
test('AGY recall requires a single matching workspace and strips request wrappers', t => {
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); } catch { return t.skip('No native SQLite'); }
  const { root, dir } = workspace(t);
  const base = path.join(dir,'.gemini','antigravity-cli');
  fs.mkdirSync(base, {recursive:true});
  const db = new DatabaseSync(path.join(base,'conversation_summaries.db'));
  db.exec('CREATE TABLE conversation_summaries(conversation_id,workspace_uris,nesting_depth)');
  for (const [i,paths] of [[root],[root,dir],[dir]].entries()) {
    db.prepare('INSERT INTO conversation_summaries VALUES (?,?,0)').run('id'+i,JSON.stringify(paths.map(p=>pathToFileURL(p).href)));
    put(path.join(base,'brain','id'+i,'.system_generated','logs','transcript.jsonl'),
      JSON.stringify({type:'USER_INPUT',source:'USER_EXPLICIT',content:'<USER_REQUEST>rollback</USER_REQUEST>private'}));
  }
  db.close();
  assert.deepEqual(recall('agy',root,'rollback',dir).matches.map(m=>m.excerpt),['rollback']);
});

const historyCli = require.resolve('../skills/understand/scripts/history.cjs');
function mining(t, host) {
  const { root, dir } = workspace(t);
  const slug = root.replace(/[^a-zA-Z0-9]/g, '-');
  function run(args, status = 0) {
    const env = { ...process.env, HOME: dir, USERPROFILE: dir, UEV_HOME: path.join(dir, 'state') };
    delete env.GROK_HOME;
    delete env.CODEX_HOME;
    const r = spawnSync(process.execPath, [historyCli, args[0], host, ...args.slice(1)],
      { cwd: root, encoding:'utf8', env });
    assert.equal(r.status, status, r.stderr);
    return status ? r.stderr : JSON.parse(r.stdout);
  }
  return { root, dir, slug, read: () => run(['read']),
    ack: (b, status) => run(['ack', b.session, b.token], status) };
}

test('history only consumes delivered Claude inputs, survives edits and rollback', t => {
  const { root, dir, slug, read, ack } = mining(t, 'claude');
  const file = path.join(dir,'.claude','projects',slug,'id.jsonl');
  const user = (uuid, text) => ({type:'user',turnOrigin:'human',sessionId:'id',cwd:root,uuid,message:{content:text}});
  const first = user('1','private sentence');
  const save = (...rows) => put(file, rows.map(r=>JSON.stringify(r)).join('\n'));
  save(first, {...first,turnOrigin:'task_notification'}, {...first,cwd:dir}, {...first,isMeta:true});
  const b = read().batches[0];
  assert.equal(b.inputs.length,1);
  assert.deepEqual(read().batches[0],b);
  save(first,user('2','next'));
  assert.equal(ack(b).acknowledged,1);
  const next = read().batches[0];
  assert.deepEqual(next.inputs.map(r=>r.text),['next']);
  save(first,user('2','changed'));
  assert.match(ack(next,1),/changed/);
  const edited = read().batches[0];
  assert.deepEqual(edited.inputs.map(r=>r.text),['changed']);
  ack(edited);
  save(first);
  assert.deepEqual(read().batches,[]);
  save(first,user('2','changed'),user('3','more'));
  assert.deepEqual(read().batches[0].inputs.map(r=>r.id),['3']);
  const state = path.join(dir,'state','history');
  const fileName = fs.readdirSync(state,{recursive:true}).find(n=>n.endsWith('.json'));
  assert.doesNotMatch(fs.readFileSync(path.join(state,fileName),'utf8'),/private sentence|changed/);
});

test('DSH history defers open turns and ignores injected messages', t => {
  const zlib = require('node:zlib');
  if (!zlib.zstdCompressSync) return t.skip('No native Zstd');
  const { root, dir, slug, read, ack } = mining(t, 'dsh');
  const file = path.join(dir,'.dsh','sessions','--'+slug.replace(/-+/g,'-').replace(/^-|-$/g,'')+'--','session-x','session.v4.jsonl.zstd');
  const rows = [{type:'session',id:'session-x',cwd:root}];
  const save = () => put(file,zlib.zstdCompressSync(Buffer.from(rows.map(r=>JSON.stringify(r)).join('\n'))));
  for (const turn of [1,2]) {
    rows.push({type:'turn/start',data:{turn}});
    for (const kind of ['runtime-context','user']) rows.push({type:'user/message',seq:rows.length,data:{source:{kind},content:kind}});
    save();
    assert.deepEqual(read().batches,[]);
    rows.push({type:'turn/end',data:{turn,reason:{kind:'completed'}}});
    save();
    const b = read().batches[0];
    assert.deepEqual(b.inputs.map(r=>r.text),['user']);
    ack(b);
  }
});

test('AGY history isolates workspaces and merges mirrored step logs', t => {
  let DatabaseSync;
  try { ({DatabaseSync} = require('node:sqlite')); } catch { return t.skip('No native SQLite'); }
  const { root, dir, read, ack } = mining(t,'agy');
  const row = i => JSON.stringify({type:'USER_INPUT',source:'USER_EXPLICIT',status:'DONE',step_index:i,content:'<USER_REQUEST>hello</USER_REQUEST>hidden'});
  let file;
  for (const store of ['antigravity','antigravity-cli']) {
    const base = path.join(dir,'.gemini',store);
    fs.mkdirSync(base,{recursive:true});
    const db = new DatabaseSync(path.join(base,'conversation_summaries.db'));
    db.exec('CREATE TABLE conversation_summaries(conversation_id,workspace_uris,nesting_depth)');
    for (const [id,p] of [['other',dir],['chat',root]]) {
      db.prepare('INSERT INTO conversation_summaries VALUES (?,?,0)').run(id,JSON.stringify([pathToFileURL(p).href]));
      file = path.join(base,'brain',id,'.system_generated','logs','transcript.jsonl');
      put(file,row(0));
    }
    db.close();
  }
  const result = read();
  assert.equal(result.batches.length,1);
  assert.deepEqual(result.batches[0].inputs,[{id:0,text:'hello'}]);
  ack(result.batches[0]);
  put(file,row(0)+'\n'+row(8));
  assert.deepEqual(read().batches[0].inputs,[{id:8,text:'hello'}]);
  const desktop = path.join(dir,'.gemini','antigravity','brain','chat','.system_generated','logs','transcript.jsonl');
  put(desktop,[row(0),row(1).replace('hello','SQLite 回滚'),row(2).replace('hello','SQLite')].join('\n'));
  assert.deepEqual(recall('agy',root,'回滚',dir).matches.map(m=>m.excerpt),['SQLite 回滚']);
  const hits = recall('agy',root,['sqlite','回滚','SQLITE','hello'],dir).matches;
  assert.equal(hits[0].excerpt,'SQLite 回滚');
  assert.equal(hits.length,3);
  assert.equal(recall('agy',root,'hello',dir).matches.length,2);
  assert.deepEqual(recall('agy',root,['sqlite','回滚','SQLITE'],dir).matches.map(h=>h.excerpt),['SQLite 回滚','SQLite']);
});

test('Grok recall reads TUI updates and Agents Window user_query text', t => {
  const { root, dir } = workspace(t);
  const encoded = encodeURIComponent(root);
  const session = path.join(dir, '.grok', 'sessions', encoded, 'sess-1');
  put(path.join(session, 'summary.json'), JSON.stringify({ info: { id: 'sess-1', cwd: root } }));
  put(path.join(session, 'updates.jsonl'), [
    { params: { update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'please rollback' } }, _meta: { promptIndex: 0 } } },
    { params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'rollback rejected' } } } },
    { params: { update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hidden' } }, _meta: { hideFromScrollback: true } } },
  ].map(x => JSON.stringify(x)).join('\n'));
  const slug = root.replace(/[^a-zA-Z0-9]/g, '-').replace(/^-/, '');
  put(path.join(dir, '.cursor', 'projects', slug, 'agent-transcripts', 'win-1', 'win-1.jsonl'),
    JSON.stringify({ role: 'user', message: { content: [{ type: 'text', text: '<user_query>rollback later</user_query>' }] } }));
  const hits = recall('grok', root, 'rollback', dir).matches.map(m => m.excerpt);
  assert.ok(hits.some(x => /rollback/.test(x)));
  assert.ok(!hits.some(x => /hidden/.test(x)));
});
test('Grok Agents Window blocks cross-repo recall and history on slug collisions', t => {
  const { dir } = workspace(t);
  const appA = path.join(dir, 'app-a');
  const appB = path.join(dir, 'app_a');
  fs.mkdirSync(appA);
  fs.mkdirSync(appB);
  const slug = appA.replace(/[^a-zA-Z0-9]/g, '-').replace(/^-/, '');
  const transcripts = path.join(dir, '.cursor', 'projects', slug, 'agent-transcripts');
  const msg = text => JSON.stringify({ role: 'user', message: { content: [{ type: 'text', text: '<user_query>' + text + '</user_query>' }] } });
  put(path.join(transcripts, 'ambiguous', 'ambiguous.jsonl'), msg('secret from unknown'));
  const ambRecall = recall('grok', appA, 'secret', dir);
  assert.deepEqual(ambRecall.matches, []);
  assert.ok(ambRecall.skipped >= 1);
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, UEV_HOME: path.join(dir, 'state') };
  delete env.GROK_HOME;
  delete env.CODEX_HOME;
  const readHistory = cwd => {
    const r = spawnSync(process.execPath, [historyCli, 'read', 'grok'], { cwd, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const ambHist = readHistory(appA);
  assert.deepEqual(ambHist.batches, []);
  assert.ok(ambHist.skipped >= 1);

  put(path.join(transcripts, 'repo-a', 'summary.json'), JSON.stringify({ info: { cwd: appA } }));
  put(path.join(transcripts, 'repo-a', 'repo-a.jsonl'), msg('only in appA'));
  put(path.join(transcripts, 'repo-b', 'summary.json'), JSON.stringify({ info: { cwd: appB } }));
  put(path.join(transcripts, 'repo-b', 'repo-b.jsonl'), msg('only in appB'));
  assert.deepEqual(recall('grok', appA, 'only in', dir).matches.map(m => m.excerpt), ['only in appA']);
  assert.deepEqual(readHistory(appA).batches.flatMap(b => b.inputs.map(i => i.text)), ['only in appA']);
});
test('Grok rejects contradictory directory markers with no session summary', t => {
  const { root, dir, read } = mining(t,'grok');
  const group = path.join(dir,'.grok','sessions',encodeURIComponent(root));
  put(path.join(group,'.cwd'),dir);
  put(path.join(group,'chat','updates.jsonl'),JSON.stringify({params:{update:{sessionUpdate:'user_message_chunk',content:'wrong-project'}}}));
  assert.deepEqual(recall('grok',root,'wrong-project',dir).matches,[]);
  assert.deepEqual(read().batches,[]);
  put(path.join(group,'.cwd'),root);
  put(path.join(group,'chat','summary.json'),JSON.stringify({cwd:root,info:{cwd:dir}}));
  assert.deepEqual(recall('grok',root,'wrong-project',dir).matches,[]);
  assert.deepEqual(read().batches,[]);
});
test('Codex recall matches session_meta cwd and skips subagent rollouts', t => {
  const { root, dir } = workspace(t);
  const day = path.join(dir, '.codex', 'sessions', '2026', '12', '30');
  const row = (cwd, extra = {}) => [
    { type: 'session_meta', payload: { id: 'thr', cwd, ...extra } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'why rollback?' }] } },
  ].map(x => JSON.stringify(x)).join('\n');
  put(path.join(day, 'rollout-2026-12-30T10-00-00-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl'), row(root));
  put(path.join(day, 'rollout-2026-12-30T10-00-01-ffffffff-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl'), row(dir));
  put(path.join(day, 'rollout-2026-12-30T10-00-02-99999999-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl'),
    row(root, { thread_source: 'subagent', parent_thread_id: 'thr' }));
  assert.deepEqual(recall('codex', root, 'rollback', dir).matches.map(m => m.excerpt), ['why rollback?']);
});
test('Grok and Codex history mine only human project inputs', t => {
  const grokCase = mining(t, 'grok');
  const encoded = encodeURIComponent(grokCase.root);
  const session = path.join(grokCase.dir, '.grok', 'sessions', encoded, 'sess-h');
  put(path.join(session, 'summary.json'), JSON.stringify({ info: { id: 'sess-h', cwd: grokCase.root } }));
  put(path.join(session, 'updates.jsonl'), JSON.stringify({
    params: { update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'keep going' } }, _meta: { promptIndex: 1 } },
  }));
  const gb = grokCase.read().batches[0];
  assert.deepEqual(gb.inputs.map(r => r.text), ['keep going']);
  grokCase.ack(gb);

  const { root, dir } = workspace(t);
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, UEV_HOME: path.join(dir, 'state') };
  delete env.GROK_HOME;
  delete env.CODEX_HOME;
  const file = path.join(dir, '.codex', 'sessions', '2026', '12', '30', 'rollout-2026-12-30T11-00-00-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl');
  put(file, [
    { type: 'session_meta', payload: { id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', cwd: root, history_mode: 'legacy' } },
    ...['# AGENTS.md instructions for /repo\n<INSTRUCTIONS>injected</INSTRUCTIONS>', '<environment_context>injected</environment_context>', '<turn_aborted>injected</turn_aborted>'].map(text =>
      ({type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text}]}})),
    { type: 'response_item', payload: { type: 'message', role: 'user', id: 'msg_1', content: [
      { type:'input_text', text:'<environment_context>injected</environment_context>' },
      { type:'input_text', text:'ship it' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'done' }] } },
  ].map(x => JSON.stringify(x)).join('\n'));
  const read = () => {
    const r = spawnSync(process.execPath, [historyCli, 'read', 'codex'], { cwd: root, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const batch = read().batches[0];
  assert.deepEqual(batch.inputs.map(r => r.text), ['ship it']);
  assert.deepEqual(recall('codex',root,'injected',dir).matches,[]);
});

test('history paginates without advancing past the displayed batch', t => {
  const { root, dir, slug, read, ack } = mining(t, 'claude');
  const rows = Array.from({length:26}, (_,i) => JSON.stringify({
    type:'user', turnOrigin:'human', sessionId:'id', cwd:root, uuid:String(i), message:{content:'repeat'}
  }));
  put(path.join(dir,'.claude','projects',slug,'id.jsonl'),rows.join('\n'));
  const page = read();
  assert.equal(page.more,true);
  assert.equal(ack(page.batches[0]).acknowledged,25);
  const last = read();
  assert.equal(last.more,false);
  assert.deepEqual(last.batches[0].inputs.map(r=>r.id),['25']);
});
