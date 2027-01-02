'use strict';
// Run with node tests/check.cjs. Repositories and state are temporary and isolated.
const path=require('node:path'), fs=require('node:fs'), os=require('node:os');
const assert=require('node:assert/strict'), {spawnSync}=require('node:child_process');
const base=fs.mkdtempSync(path.join(os.tmpdir(),'uev tests '));
const dir=path.join(base,'示例 project'), state=path.join(base,'state');
fs.mkdirSync(dir);
const hooks=path.resolve(__dirname,'../hooks/gate.cjs');
const script=path.resolve(__dirname,'../skills/verify/scripts/check.cjs');
const env={...process.env,UEV_HOME:state,GIT_CONFIG_GLOBAL:path.join(base,'unused'),GIT_CONFIG_NOSYSTEM:'1'};
for(const k of ['GIT_DIR','GIT_INDEX_FILE','GIT_WORK_TREE','GIT_COMMON_DIR']) delete env[k];
function run(cmd,args,input,status=0) {
  const r=spawnSync(cmd,args,{env,cwd:dir,input,encoding:'utf8',timeout:20000});
  assert.equal(r.status,status, (r.error?.message||'')+r.stderr+r.stdout);
  return (status?r.stderr:r.stdout).trim();
}
const git=(...args)=>run('git',['-c','user.name=UEV','-c','user.email=test@example.invalid','-c','core.autocrlf=false',...args]);
const put=(f,data)=>fs.writeFileSync(path.join(dir,f),data);
const hook=(event,extra={})=>JSON.parse(run(process.execPath,[hooks],JSON.stringify({
  session_id:'session-1',cwd:dir,hook_event_name:event,...extra
}))||'{}');
const begin=()=>hook('UserPromptSubmit');
const stop=()=>hook('Stop');
const cli=(args,status)=>run(process.execPath,[script,...args],undefined,status);
const cmd=(mode)=>[mode,'--',process.execPath,'--test','--test-reporter=tap','check.cjs'];
let count=0;
function test(label,fn){fn();console.log('PASS',++count,label);}
try {
  test('Load shared defaults and keep the five skill bodies free of duplicate policy',()=>{
    const start=hook('SessionStart',{source:'startup'}).hookSpecificOutput;
    assert.equal(start?.hookEventName,'SessionStart');
    const defaults=fs.readFileSync(path.resolve(__dirname,'../skills/understand/references/defaults.md'),'utf8').trim();
    assert.ok(start.additionalContext.includes(defaults));
    assert.match(defaults,/\bmislead\b/);
    for(const name of ['understand','execute','verify','acceptance','simplify']){
      const skill=fs.readFileSync(path.resolve(__dirname,'../skills',name,'SKILL.md'),'utf8');
      if(name==='simplify'){
        assert.match(skill,/^disable-model-invocation:\s*true$/m);
        const policy=fs.readFileSync(path.resolve(__dirname,'../skills',name,'agents/openai.yaml'),'utf8');
        assert.match(policy,/^  allow_implicit_invocation: false$/m);
      }
      assert.match(skill,/references\/defaults\.md/);
      assert.doesNotMatch(skill,/mismain\x20agent|Reply in Simplified Chinese/);
    }
    const understand=fs.readFileSync(path.resolve(__dirname,'../skills/understand/SKILL.md'),'utf8');
    assert.match(understand,/^disable-model-invocation:\s*true$/m);
    assert.match(understand,/<handle>-mode/);
    assert.match(understand,/always ask the user what name\/handle/);
    assert.match(understand,/user-level global skills directory.*~\/\.claude\/skills\//);
    assert.match(understand,/~\/\.grok\/skills\//);
    assert.match(understand,/~\/\.agents\/skills\//);
    assert.match(understand,/claude, agy, dsh, grok or codex/);
    const rootManifest=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../plugin.json'),'utf8'));
    const claudeManifestPath=path.resolve(__dirname,'../.claude-plugin/plugin.json');
    if(fs.existsSync(claudeManifestPath)){
      const claudeManifest=JSON.parse(fs.readFileSync(claudeManifestPath,'utf8'));
      assert.deepEqual(rootManifest,{...claudeManifest,extensions:{'com.openai':{hooks:'./hooks/codex.json'}}});
    }
    const marketplacePath=path.resolve(__dirname,'../.claude-plugin/marketplace.json');
    if(fs.existsSync(marketplacePath)){
      const marketplace=JSON.parse(fs.readFileSync(marketplacePath,'utf8'));
      assert.equal(marketplace.plugins[0]?.name,rootManifest.name);
      assert.equal(marketplace.plugins[0]?.source,'./');
    }
    assert.match(fs.readFileSync(path.resolve(__dirname,'../LICENSE'),'utf8'),/LicenseRef-MITNC-1\.1/);
    if(fs.existsSync(path.resolve(__dirname,'../docs'))){
      assert.ok(fs.existsSync(path.resolve(__dirname,'../docs/PORTABLE.md')));
    }
  });
  test('Non-Git discussion',()=>{begin();assert.deepEqual(stop(),{});});
  test('New repository and unborn HEAD',()=>{
    begin();git('init','-q');
    put('check.cjs', "require('node:test')('actual value',()=>require('node:assert').equal(require('node:fs').readFileSync('value.txt','utf8'),'ok'))");
    put('value.txt','ok');assert.equal(stop().decision,'block');
    cli(cmd('run'));assert.match(stop().systemMessage,/临时报告.*node --test/);
  });
  git('add','.');git('commit','-qm','initial');
  test('Do not reuse receipts issued before direct command validation',()=>{
    const file=path.join(state,'projects',fs.readdirSync(path.join(state,'projects')).find(n=>n.endsWith('.result')));
    cli(cmd('run'));
    const old=JSON.parse(fs.readFileSync(file));
    delete old.format;
    fs.writeFileSync(file,JSON.stringify(old));
    cli(['status'],1);
  });
  test('Reject interactive shells, converted switches and inline shell checks',()=>{
    for(const args of [['cmd.exe','D:/','C:/','npm test'],['cmd','/d','/c','npm test'],['sh','-c','true'],['pwsh','-Command','exit 0']]){
      assert.match(cli(['run','--',...args],1),/直接运行/);
      cli(['status'],1);
    }
  });
  test('Nested npm scripts actually run, propagate failure and run again on Stop',()=>{
    fs.mkdirSync(path.join(dir,'frontend'));
    put('frontend/package.json',JSON.stringify({name:'example',scripts:{test:'node validate.cjs',build:'node validate.cjs'}}));
    put('frontend/validate.cjs',"if(require('node:fs').readFileSync('../value.txt','utf8')!=='ok')process.exit(13);console.log('TAP version 13\\n1..1\\nok 1 - ran: '+process.env.npm_lifecycle_event)");
    Object.assign(env,{npm_config_cache:path.join(base,'cache'),npm_config_update_notifier:'false',npm_config_offline:'true'});
    const prefix=[process.platform==='win32'?'npm.cmd':'npm','--prefix','frontend'];
    assert.match(cli(['run','--',...prefix,'run','build']),/ran: build/);
    assert.match(cli(['bind','--',...prefix,'test']),/ran: test/);
    begin();put('value.txt','broken');
    assert.match(stop().reason,/退出码 13/);
    cli(['status'],1);
    put('value.txt','ok');put('frontend/note.js','// fix');
    assert.match(stop().systemMessage,/已登记检查通过/);
    begin();put('value.txt','broken again');
    assert.match(stop().reason,/退出码 13/);
    const receipt=path.join(state,'projects',fs.readdirSync(path.join(state,'projects')).find(n=>n.endsWith('.result')));
    const failure=JSON.parse(fs.readFileSync(receipt,'utf8'));
    assert.equal(failure.kind,'failed');
    assert.match(stop().systemMessage,/终止自动重试.*退出码 13/);
    assert.equal(JSON.parse(fs.readFileSync(receipt,'utf8')).started,failure.started);
    put('value.txt','ok');
    cli(['unbind']);
  });
  test('Failed, blocked and invalid checks stay distinct from missing evidence',()=>{
    for (const [args,pattern] of [
      [[process.execPath,'bad.cjs'],/已运行，检查未通过，退出码 17/],
      [['uev-missing-runner-123'],/验收受阻/],
      [[process.execPath,'invalid.cjs'],/检查报告无效/],
      [[process.execPath,'fail-tap.cjs'],/已运行，检查未通过/],
    ]) {
      begin();
      put('bad.cjs','process.exit(17)');
      put('fail-tap.cjs','console.log("TAP version 13\\nnot ok 1 - failed\\n1..1")');
      put('invalid.cjs','console.log("no plan")');
      put('value.txt',args.join(' '));
      cli(['run','--',...args],1);
      cli(['status'],1);
      const first=stop();
      assert.equal(first.decision,'block');
      assert.match(first.reason,pattern);
      assert.doesNotMatch(first.reason,/缺少当前版本/);
      assert.match(stop().systemMessage,/未通过，终止自动重试/);
      begin();
      put('value.txt','new version');
      assert.match(stop().reason,/缺少当前版本/);
    }
    put('value.txt','ok');
  });
  test('An exit code of zero cannot replace evidence',()=>{
    for(const text of ['', 'PASS', 'TAP version 13\n1..0','TAP version 13\n1..2\nok 1 - first',
          'TAP version 13\n1..1\nnot ok 1 - hidden failure','TAP version 13\n1..1\nok 1 - ignored # SKIP',
          'TAP version 13\n1..1\nok 1 - fake # TODO','TAP version 13\nok 1 - early return',
          'TAP version 13\n1..2\nok 1 - a\nok 1 - a','TAP version 13\n1..1\nok 1 - a\nBail out!']) {
      put('pretend.cjs','console.log('+JSON.stringify(text)+')');
      cli(['run','--',process.execPath,'pretend.cjs'],1);
      cli(['status'],1);
    }
  });
  test('A bound check cannot lose a case or substitute one with the same total',()=>{
    const fixture=names=>put('case.cjs',names.map(n=>"require('node:test')('"+n+"',()=>require('node:assert').ok(true))").join('\n'));
    const command=[process.execPath,'--test','--test-reporter=tap','case.cjs'];
    fixture(['a','b']); cli(['bind','--',...command]);
    for (const names of [['a'],['a','c'],['a','a']]){
      fixture(names);assert.match(cli(['run'],1),/少跑或替换/);cli(['status'],1);
    }
    fixture(['b','a','c']);cli(['run']);cli(['status']);
    begin();put('case-change.js','// update');cli(['unbind']);
    assert.match(stop().systemMessage,/待复核/);
  });
  test('Consecutive Git turns receive only the path and get fresh baselines',()=>{
    for (const value of ['first','second']) {
      put('turn.txt',value);
      const context=begin().hookSpecificOutput.additionalContext;
      assert.equal(context,'UEV checker '+JSON.stringify(script));
      assert.deepEqual(stop(),{});
    }
  });
  test('Clean workspace',()=>{begin();assert.deepEqual(stop(),{});});
  test('Dirty workspace unchanged',()=>{put('a.js','a');begin();assert.deepEqual(stop(),{});});
  test('Changed untracked content, no check',()=>{begin();put('a.js','b');assert.equal(stop().decision,'block');});
  test('Manual proof and invalidate after edit',()=>{
    cli(cmd('run'));assert.match(stop().systemMessage,/未登记/);
    begin();put('a.js','c');cli(['status'],1);assert.equal(stop().decision,'block');
  });
  test('Repeated failure warns without claiming success',()=>{
    assert.equal(stop().decision,'block');assert.match(stop().systemMessage,/未通过/);
  });
  test('Staged only',()=>{begin();git('add','a.js');assert.equal(stop().decision,'block');});
  test('Already committed',()=>{begin();git('commit','-qm','change');assert.equal(stop().decision,'block');});
  test('Earlier receipt for same snapshot is stale',()=>{
    cli(cmd('run'));put('a.js','x');begin();put('a.js','c');assert.equal(stop().decision,'block');
  });
  test('Failed check supersedes prior receipt',()=>{
    begin();put('a.js','d');put('fail.cjs','process.exit(2)');cli(cmd('run'));
    assert.match(cli(['run','--',process.execPath,'fail.cjs'],1),/退出码 2/);
    assert.equal(stop().decision,'block');
  });
  test('Concurrent changes invalidate evidence without assigning authorship or looping',()=>{
    begin();put('a.js','mine');cli(cmd('run'));put('other.js','parallel');
    const first=stop();
    assert.equal(first.decision,'block');
    assert.match(first.reason,/旧结果已失效.*other\.js.*核对归属/);
    assert.match(stop().systemMessage,/未通过，终止自动重试/);
    cli(['status'],1);
  });
  test('Changed while checking',()=>{
    put('write.cjs',"require('node:fs').writeFileSync('a.js','e');require('node:fs').writeFileSync('coverage.log','data')");
    const msg=cli(['run','--',process.execPath,'write.cjs'],1);
    assert.match(msg,/a\.js/);assert.match(msg,/coverage\.log/);
    cli(['status'],1);
  });
  test('Reject unrelated commands and invalidate prior success',()=>{
    cli(cmd('run'));
    for(const args of [['git','status'],[process.execPath,'--check','a.js'],[process.execPath,'-e',''],[process.execPath,'--eval=1']])
      assert.match(cli(['run','--',...args],1),/不能作为验收/);
    cli(['status'],1);
  });
  test('Hide free-form arguments from status and hook',()=>{
    begin();put('a.js','a');
    cli(['run','--',process.execPath,'--test-reporter=tap','check.cjs','--token','test-secret']);
    for(const text of [cli(['status']),stop().systemMessage]) {
      assert.match(text,/临时报告.*check\.cjs/);
      assert.doesNotMatch(text,/test-secret|已登记检查通过/);
    }
  });
  test('Quick scan for large untracked files, full evidence for checks',()=>{
    const full=path.join(dir,'data.bin'), size=11*1024*1024;
    fs.writeFileSync(full,Buffer.alloc(size,65));begin();
    const record=fs.readdirSync(path.join(state,'turns'))[0];
    const {base}=JSON.parse(fs.readFileSync(path.join(state,'turns',record)));
    assert.match(base.files['data.bin'],/stat:/);
    cli(cmd('run'));cli(['status']);assert.deepEqual(stop(),{});
    const st=fs.statSync(full);
    const fd=fs.openSync(full,'r+');fs.writeSync(fd,Buffer.from('B'),0,1,32);fs.closeSync(fd);
    fs.utimesSync(full,st.atime,st.mtime);cli(['status'],1);
    fs.unlinkSync(full);
  });
  test('Project-bound command rejects alternative',()=>{
    put('other.cjs',"require('node:assert').ok(1)");cli(cmd('bind'));begin();put('value.txt','bad');
    cli(['run','--',process.execPath,'other.cjs'],1);assert.equal(stop().decision,'block');
  });
  test('Automatic check after fix',()=>{
    put('value.txt','ok');put('a.js','g');assert.match(stop().systemMessage,/已登记检查通过/);
  });
  test('Test changes signalled',()=>{
    begin();put('a.test.js','test.skip()');const reason=stop().reason;
    assert.match(reason,/新增跳过/);assert.doesNotMatch(reason,/断言变更|文件删除/);
    const warning=stop().systemMessage;
    assert.match(warning,/需人工复核/);assert.doesNotMatch(warning,/通过/);
  });
  test('Reject trivial proof',()=>cli(['run','--',process.execPath,'--version'],1));
  test('Deletion of tests requires review',()=>{
    git('add','a.test.js');git('commit','-qm','fixture');begin();
    fs.unlinkSync(path.join(dir,'a.test.js'));assert.match(stop().reason,/删除/);
    assert.match(stop().systemMessage,/待复核/);
  });
  test('Removed case or changed assertion in a tracked file still warns on the second stop',()=>{
    const initial="test('case',()=>{\n  assert.ok(actual);\n});\n";
    put('a.test.js',initial);git('add','a.test.js');git('commit','-qm','cases');
    for(const next of ['// removed case',initial.replace('actual','true')]) {
      begin();put('a.test.js',next);
      const {decision,reason}=stop();
      assert.equal(decision,'block');
      assert.match(reason,/既有断言变更/);
      if(next.startsWith('//')) assert.match(reason,/测试定义删除/);
      else assert.doesNotMatch(reason,/测试定义删除|新增跳过/);
      assert.match(stop().systemMessage,/需人工复核/);
      put('a.test.js',initial);
    }
  });
  test('Restored tests clear the warning after verification',()=>{
    begin();put('a.test.js','test.skip("skipped")');assert.equal(stop().decision,'block');
    git('restore','a.test.js');put('a.js','restored');assert.match(stop().systemMessage,/已登记检查通过/);
  });
  test('Opt out and discussion',()=>{cli(['unbind']);begin();assert.deepEqual(stop(),{});});
  test('Markdown only',()=>{begin();put('readme.md','hello');assert.deepEqual(stop(),{});});
  test('Removed tracked file',()=>{begin();fs.unlinkSync(path.join(dir,'a.js'));assert.equal(stop().decision,'block');});
  test('Guard destructive git calls without executing them',()=>{
    for(const command of ['git push origin main --force','git clean -fd','git reset --hard HEAD','git push -f origin main'])
      assert.equal(hook('PreToolUse',{tool_input:{command}}).hookSpecificOutput.permissionDecision,'deny');
    for(const command of ['git status','git reset --soft HEAD','git push origin main','echo git reset --hard'])
      assert.deepEqual(hook('PreToolUse',{tool_input:{command}}),{});
  });
  test('Allow simple dry runs, guard each command separately',()=>{
    for(const command of ['git clean -nfd','git clean -fd --dry-run','git push --force --dry-run'])
      assert.deepEqual(hook('PreToolUse',{tool_input:{command}}),{});
    assert.equal(hook('PreToolUse',{tool_input:{command:'git clean -fd --dry-run && git reset --hard'}}).hookSpecificOutput.permissionDecision,'deny');
  });
  const agyHook=(event,extra={})=>JSON.parse(run(process.execPath,[hooks],JSON.stringify({
    conversationId:'agy-conv-1',cwd:dir,workspacePaths:[dir],hookEventName:event,...extra
  }))||'{}');
  if(fs.existsSync(path.resolve(__dirname,'../hooks.json'))){
    test('AGY root hooks.json schema and real shell execution',()=>{
      const repoRoot=path.resolve(__dirname,'..');
      const cfg=JSON.parse(fs.readFileSync(path.join(repoRoot,'hooks.json'),'utf8'));
      assert.ok(cfg.uev);
      assert.equal(cfg.uev.SessionStart[0].type,'command');
      assert.equal(cfg.uev.PreInvocation[0].type,'command');
      assert.equal(cfg.uev.PreToolUse[0].matcher,'run_command');
      assert.equal(cfg.uev.Stop[0].type,'command');
      const cmdStr=cfg.uev.SessionStart[0].command;
      const shell=process.platform==='win32'?['cmd.exe',['/d','/c',cmdStr]]:['sh',['-c',cmdStr]];
      const r=spawnSync(shell[0],shell[1],{
        cwd:repoRoot,
        env,
        input:JSON.stringify({conversationId:'agy-shell',cwd:dir,workspacePaths:[dir],hookEventName:'SessionStart'}),
        encoding:'utf8',
        timeout:20000
      });
      assert.equal(r.status,0,r.stderr+r.stdout);
      const parsed=JSON.parse(r.stdout.trim());
      assert.deepEqual(Object.keys(parsed),['injectSteps']);
    });
  }
  test('AGY SessionStart uses strict protojson and skips subagents',()=>{
    const out=agyHook('SessionStart');
    assert.deepEqual(Object.keys(out),['injectSteps']);
    const defaults=fs.readFileSync(path.resolve(__dirname,'../skills/understand/references/defaults.md'),'utf8').trim();
    assert.ok(out.injectSteps[0].systemMessage.systemMessage.includes(defaults));
    assert.doesNotMatch(out.injectSteps[0].systemMessage.systemMessage,/uev:execute/);
    assert.deepEqual(agyHook('SessionStart',{parentConversationId:'parent-1'}),{});
  });
  test('AGY only advertises a real project runner, including from nested directories',()=>{
    const root=fs.mkdtempSync(path.join(base,'runner ')), cwd=path.join(root,'src');
    fs.mkdirSync(cwd);
    run('git',['-C',root,'init','-q']);
    const message=()=>agyHook('SessionStart',{cwd,workspacePaths:[cwd]}).injectSteps[0].systemMessage.systemMessage;
    const runner=path.join(root,'.uev','control.mjs');
    assert.doesNotMatch(message(),/control\.mjs/);
    fs.mkdirSync(runner,{recursive:true});
    assert.doesNotMatch(message(),/control\.mjs/);
    fs.rmdirSync(runner);
    fs.writeFileSync(runner,"throw Error('must not run during startup')");
    assert.match(message(),/node \.uev\/control\.mjs list.*node \.uev\/control\.mjs run/);
  });
  test('AGY PreInvocation gates on invocationNum 0, skips subagents and empty workspace',()=>{
    const out0=agyHook('PreInvocation',{invocationNum:0,lastUserInput:'edit a'});
    assert.deepEqual(Object.keys(out0),['injectSteps']);
    assert.equal(out0.injectSteps[0].systemMessage.systemMessage,'UEV checker '+JSON.stringify(script));
    const outOmitted=agyHook('PreInvocation',{lastUserInput:'edit b'});
    assert.deepEqual(Object.keys(outOmitted),['injectSteps']);
    assert.deepEqual(agyHook('PreInvocation',{invocationNum:1,lastUserInput:'edit b'}),{});
    assert.deepEqual(agyHook('PreInvocation',{parentConversationId:'parent-1',invocationNum:0}),{});
    const emptyWs=JSON.parse(run(process.execPath,[hooks],JSON.stringify({
      conversationId:'agy-empty',cwd:'',workspacePaths:[],hookEventName:'PreInvocation',invocationNum:0
    }))||'{}');
    assert.deepEqual(emptyWs,{});
  });
  test('AGY PreToolUse enforces git guard including subagents and ignores other tools',()=>{
    for(const cmdStr of ['git push origin main --force','git reset --hard HEAD','git clean -fd']){
      const out=agyHook('PreToolUse',{toolCall:{name:'run_command',args:{CommandLine:cmdStr}}});
      assert.equal(out.decision,'deny');
      assert.ok(out.reason);
    }
    const subDeny=agyHook('PreToolUse',{
      rootConversationId:'root-1',
      toolCall:{name:'run_command',args:{CommandLine:'git reset --hard'}}
    });
    assert.equal(subDeny.decision,'deny');
    assert.deepEqual(agyHook('PreToolUse',{toolCall:{name:'run_command',args:{CommandLine:'git status'}}}),{decision:'allow'});
    assert.deepEqual(agyHook('PreToolUse',{toolCall:{name:'run_command',args:{CommandLine:'git clean -fd --dry-run'}}}),{decision:'allow'});
    assert.deepEqual(agyHook('PreToolUse',{toolCall:{name:'read_file',args:{Path:'README.md'}}}),{decision:'allow'});
  });
  test('AGY Stop lifecycle, continuation preservation, terminationReason, fullyIdle and subagent skip',()=>{
    const id='agy-stop-1';
    const call=(event,extra={})=>agyHook(event,{conversationId:id,lastUserInput:'fix it',...extra});
    call('PreInvocation',{invocationNum:0});
    assert.deepEqual(call('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true}),{decision:'allow'});
    call('PreInvocation',{invocationNum:0});
    put('a.js','agy-1');
    const c1=call('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true});
    assert.equal(c1.decision,'continue');
    assert.match(c1.reason,/缺少当前版本的完整测试报告/);
    // Re-entry with invocationNum: 0 and same lastUserInput must preserve baseline and blocks
    assert.deepEqual(call('PreInvocation',{invocationNum:0}),{});
    assert.equal(call('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true}).decision,'continue');
    const c3=call('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true});
    assert.equal(c3.decision,'allow');
    assert.match(c3.reason,/未通过/);
    // Manual proof -> allow with notice
    call('PreInvocation',{invocationNum:0});
    put('a.js','agy-2');
    cli(cmd('run'));
    const ok=call('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true});
    assert.equal(ok.decision,'allow');
    assert.match(ok.reason,/临时报告/);
    // Bound check fail -> continue -> fix -> allow
    cli(cmd('bind'));
    call('PreInvocation',{invocationNum:0});
    put('value.txt','bad');
    assert.equal(call('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true}).decision,'continue');
    put('value.txt','ok');
    put('a.js','agy-3');
    const boundOk=call('Stop',{terminationReason:'NO_TOOL_CALL',fullyIdle:true});
    assert.equal(boundOk.decision,'allow');
    assert.match(boundOk.reason,/已登记检查通过/);
    cli(['unbind']);
    // Subagent stop always allows even with dirty worktree
    assert.deepEqual(agyHook('Stop',{conversationId:'agy-sub',rootConversationId:id,terminationReason:'NO_TOOL_CALL',fullyIdle:true}),{decision:'allow'});
    // fullyIdle: false keeps baseline across wakeup until final Stop
    call('PreInvocation',{invocationNum:0,lastUserInput:'bg task'});
    put('a.js','agy-bg');
    assert.deepEqual(call('Stop',{lastUserInput:'bg task',terminationReason:'NO_TOOL_CALL',fullyIdle:false}),{decision:'allow'});
    assert.deepEqual(call('PreInvocation',{lastUserInput:'bg task',invocationNum:0}),{});
    assert.equal(call('Stop',{lastUserInput:'bg task',terminationReason:'NO_TOOL_CALL',fullyIdle:true}).decision,'continue');
    // USER_CANCELED and ERROR allow and clear turn state
    assert.deepEqual(call('Stop',{lastUserInput:'bg task',terminationReason:'USER_CANCELED',fullyIdle:true}),{decision:'allow'});
    call('PreInvocation',{invocationNum:0,lastUserInput:'err task'});
    put('a.js','agy-err');
    assert.deepEqual(call('Stop',{lastUserInput:'err task',terminationReason:'ERROR',fullyIdle:true}),{decision:'allow'});
  });
  for(const [manifest,script,tool] of [['.grok-plugin','grok','run_terminal_command'],['.codex-plugin','codex','Bash']]){
    const root=path.resolve(__dirname,'..');
    const file=path.join(root,manifest,'plugin.json');
    if(!fs.existsSync(file)) continue;
    test(script+' native manifest and shell guard work from the bundle',()=>{
      const config=JSON.parse(fs.readFileSync(path.resolve(root,JSON.parse(fs.readFileSync(file,'utf8')).hooks),'utf8'));
      assert.match(tool,new RegExp('^('+config.hooks.PreToolUse[0].matcher+')$'));
      const result=JSON.parse(run(process.execPath,[path.join(root,'hooks',script+'.cjs')],JSON.stringify({
        cwd:dir,hook_event_name:'PreToolUse',tool_name:tool,tool_input:{command:'git reset --hard'}
      })));
      assert.equal(result.decision ?? result.hookSpecificOutput.permissionDecision,'deny');
    });
  }
  if(fs.existsSync(path.resolve(__dirname,'../install.cjs')) && fs.existsSync(path.resolve(__dirname,'../hooks.json'))){
    test('install.cjs --agy installs native plugin, protects existing dir and updates with --force',()=>{
      const installer=path.resolve(__dirname,'../install.cjs');
      const portable=path.join(base,'portable');
      run(process.execPath,[installer,portable]);
      assert.ok(fs.existsSync(path.join(portable,'simplify/SKILL.md')));
      assert.ok(fs.existsSync(path.join(portable,'acceptance/assets/journeys.mjs')));
      assert.ok(fs.existsSync(path.join(portable,'acceptance/agents/openai.yaml')));
      const target=path.join(base,'agy-plugin-uev');
      run(process.execPath,[installer,'--agy',target]);
      for(const rel of ['plugin.json','hooks.json','hooks/gate.cjs','hooks/core.cjs','hooks/policy.cjs','skills/understand/SKILL.md','skills/execute/SKILL.md','skills/verify/SKILL.md']){
        assert.ok(fs.existsSync(path.join(target,rel)),'missing '+rel);
      }
      assert.equal(fs.existsSync(path.join(target,'hooks/hooks.json')),false);
      assert.match(run(process.execPath,[installer,'--agy',target],undefined,1),/已存在/);
      run(process.execPath,[installer,'--agy','--force',target]);
      assert.ok(fs.existsSync(path.join(target,'hooks.json')));
    });
  }
  test('Edited journeys are reviewed like tests, feature maps stay plain Markdown',()=>{
    const {sensitive}=require('../skills/verify/scripts/check.cjs');
    assert.ok(sensitive('.uev/journeys.mjs'));
    assert.ok(sensitive('packages/app/.uev/control.mjs'));
    assert.ok(!sensitive('.uev/features/notes.md'));
  });
  const acceptanceSuite=path.resolve(__dirname,'acceptance.cjs');
  if(fs.existsSync(acceptanceSuite)){
    test('Acceptance control runner passes its live-app suite',()=>{
      const r=spawnSync(process.execPath,['--test','--test-reporter=tap',acceptanceSuite],{encoding:'utf8',timeout:120000,env});
      assert.equal(r.status,0,(r.error?.message||'')+r.stdout+r.stderr);
      assert.match(r.stdout,/^# pass [1-9]/m);
    });
  }
  const dshSuite=path.resolve(__dirname,'dsh.mjs');
  if(fs.existsSync(dshSuite)){
    test('DSH bundle passes its simulated-host suite',()=>{
      const r=spawnSync(process.execPath,[dshSuite],{encoding:'utf8',timeout:120000,env});
      assert.equal(r.status,0,(r.error?.message||'')+r.stdout+r.stderr);
      assert.match(r.stdout,/PASSED \d+ DSH tests/);
    });
  }
  const hostSuite=path.resolve(__dirname,'hosts.cjs');
  if(fs.existsSync(hostSuite)){
    test('Grok Build and Codex adapters pass their simulated-host suite',()=>{
      const r=spawnSync(process.execPath,[hostSuite],{encoding:'utf8',timeout:120000,env});
      assert.equal(r.status,0,(r.error?.message||'')+r.stdout+r.stderr);
      assert.match(r.stdout,/PASSED \d+ host tests/);
    });
  }
}finally{fs.rmSync(base,{recursive:true,force:true});}
