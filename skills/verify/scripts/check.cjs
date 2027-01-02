'use strict';
// The CLI and Claude hooks share one definition of "the version we checked".
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const home = path.resolve(process.env.UEV_HOME || path.join(os.homedir(), '.uev'));
function digest(x) { return createHash('sha256').update(x).digest('hex'); }
function read(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + randomUUID();
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function git(cwd, args, optional = false) {
  const p = spawnSync('git', ['--no-optional-locks', '-c','core.fsmonitor=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true, timeout: 12000, maxBuffer: 16*1024*1024 });
  if (p.error) throw p.error;
  if (p.status === 0) return p.stdout;
  if (optional && (p.status === 1 || /not a git repository/i.test(p.stderr))) return '';
  throw Error('Git 检查失败，退出码 ' + p.status + '。请检查仓库和 Git 权限。');
}
function project(cwd) {
  const root = git(cwd, ['rev-parse','--show-toplevel'], true).trimEnd();
  if (!root) return null;
  const dir = fs.realpathSync.native(root);
  const file = path.join(home, 'projects', digest(dir));
  return {dir, binding:file+'.command', receipt:file+'.result'};
}
// The lightweight scan only decides whether a turn has work to verify.
// Evidence, status and before/after comparisons always use content hashes.
function snapshot(p, quick=false) {
  const head = git(p.dir, ['rev-parse','--verify','--quiet','HEAD'],true).trim();
  const status = git(p.dir, ['status','--porcelain=v1','-z','--no-renames','-uall','--ignore-submodules=none']);
  const files = Object.create(null);
  let partial=false;
  const buffer = Buffer.allocUnsafe(65536);
  for (const row of status.split('\0').filter(Boolean)) {
    const name = row.slice(3), file = path.join(p.dir, name);
    const st = fs.lstatSync(file,{throwIfNoEntry:false,bigint:true});
    let value = 'deleted';
    if (st?.isSymbolicLink()) value = 'link:'+fs.readlinkSync(file);
    else if (quick && row.startsWith('?? ') && st?.isFile() && st.size>10485760n) {
      partial=true;
      value=['stat',st.ino,st.size,st.mtimeNs,st.ctimeNs].join(':');
    } else if (st?.isFile()) {
      const hash = createHash('sha256');
      const fd = fs.openSync(file, 'r');
      try {
        let n;
        while ((n=fs.readSync(fd, buffer))>0) hash.update(buffer.subarray(0,n));
      } finally { fs.closeSync(fd); }
      value = hash.digest('hex');
    } else if (st) value = 'special';
    files[name] = row.slice(0,2)+':'+value;
  }
  return {head, files, partial, id:digest(JSON.stringify([head,files]))};
}
function changed(p, base, now) {
  const names = new Set([...Object.keys(base.files),...Object.keys(now.files)]
    .filter(f=>base.files[f]!==now.files[f]));
  if (base.head!==now.head) {
    const files = base.head && now.head ?
      git(p.dir,['diff','--name-only','--no-renames','--no-ext-diff','--no-textconv','-z',base.head,now.head]) :
      git(p.dir,['ls-files','-z']);
    for (const f of files.split('\0')) if(f) names.add(f);
  }
  return [...names];
}
const sensitive=f=>/(^|[./_-])(tests?|spec|__tests__|hooks|ci|\.github|verify|check)([./_-]|$)|(^|\/)\.uev\/[\w-]+\.mjs$/i.test(f);
function testRisk(p,head,names) {
  const risks=new Set();
  const candidates=names.filter(sensitive);
  const skip=/\.(skip|todo)\s*\(|\b(xdescribe|xit|xtest|pytest\.mark\.skip|unittest\.skip|SkipTest)\b|@Disabled\b/;
  const args=[];
  for(const name of candidates) {
    const f=path.join(p.dir,name);
    const st=fs.lstatSync(f,{throwIfNoEntry:false});
    if (!st) { risks.add('测试或检查文件删除'); continue; }
    if(!st.isFile() || st.size>1024*1024) { risks.add('文件类型或大小超出检查范围'); continue; }
    if (!head || !git(p.dir,['--literal-pathspecs','ls-files','-z','--',name])) {
      if(skip.test(fs.readFileSync(f,'utf8'))) risks.add('新增跳过或待办标记');
    } else args.push(name);
  }
  if (args.join(' ').length>12000) risks.add('文件列表过长，未完整比较');
  else if (args.length) {
    const diff=git(p.dir,['--literal-pathspecs','diff','--no-renames','--no-ext-diff','--no-textconv','--no-color','-U0',head,'--',...args]);
    for (const line of diff.split('\n')) {
      if (line.startsWith('+') && skip.test(line)) risks.add('新增跳过或待办标记');
      if (!line.startsWith('-') || line.startsWith('---')) continue;
      if (/\b(?:it|test|describe|func\s+Test\w+|def\s+test_\w+)\s*(?:[.(]|\s)|@Test\b/.test(line)) risks.add('测试定义删除或改写');
      if (/\b(?:expect|assert\w*|require\.(?:Equal|True))\s*(?:[.(]|\s)/.test(line)) risks.add('既有断言变更');
    }
  }
  return [...risks].join('、');
}
function changeSummary(names) {
  return names.slice(0,6).map(f=>JSON.stringify(f.slice(0,120))).join('、') +
    (names.length>6?' 等 '+names.length+' 项':'') || 'HEAD 发生变化';
}
// Evidence is a complete, flat TAP stream from this execution. Other output
// can be useful for diagnosis but cannot establish which checks actually ran.
function collect(stdout) {
  const cases=[];
  let plan, number=0, suites=0;
  const invalid=()=>{throw Error('缺少完整的测试报告。请让实际测试输出平铺 TAP 13，例如 node --test --test-reporter=tap。');};
  function finish() {
    if (!plan || plan!==number) invalid();
  }
  for (const line of stdout.split(/\r?\n/)) {
    if (/^TAP version (13|14)$/.test(line)) {
      if (suites) finish();
      suites++; plan=undefined; number=0; continue;
    }
    if (/^\s*(?:not ok\b|Bail out!|# (?:fail|skipped|cancelled|todo) [1-9])|^\s*ok\b.*#\s*(?:skip|todo)\b/i.test(line))
      throw Error('报告出现失败、跳过或未完成的用例。请查明原因后重跑。');
    if (!suites) continue; // package-manager banner
    if (!line.trim() || /^#/.test(line)) continue;
    if (/^\s+(?:ok\b|1\.\.|TAP version)/.test(line)) invalid();
    if (/^\s/.test(line)) continue; // TAP diagnostics
    const end=line.match(/^1\.\.(\d+)$/);
    if (end) {
      if (plan!==undefined || (number && number!==Number(end[1]))) invalid();
      plan=Number(end[1]); continue;
    }
    const pass=line.match(/^ok (\d+) - (.+)$/);
    if (!pass || Number(pass[1])!==++number) invalid();
    const name=pass[2].replace(/\s+#\s*time=.*$/,'').trim();
    if (!name) invalid();
    cases.push(digest(suites+'\n'+name));
  }
  finish();
  return cases.sort();
}
function requireCases(required,actual) {
  const remaining=new Map();
  for(const id of actual) remaining.set(id,(remaining.get(id)||0)+1);
  let missing=0;
  for(const id of required) {
    if(!remaining.get(id)) missing++;
    else remaining.set(id,remaining.get(id)-1);
  }
  if(missing) throw Error('少跑或替换了 '+missing+' 项已登记检查，不能用其他用例抵消。');
}
function binding(p) {
  const saved=read(p.binding);
  if (saved===null) return null;
  if (saved.format!==2 || !Array.isArray(saved.argv) || !Array.isArray(saved.cases) || !saved.cases.length)
    throw Error('旧登记没有用例基线，已停止自动执行。请核对后重新登记。');
  return saved;
}
function currentReceipt(p,snap,since) {
  const saved=binding(p), r=read(p.receipt);
  if(snap.partial || r?.format!==2 || !Number.isFinite(r.started) ||
      r.started<since || r.version!==snap.id ||
      r.contract!==(saved?digest(JSON.stringify(saved)):null)) return null;
  return r;
}
function failure(p,snap,since=0) {
  const r=currentReceipt(p,snap,since);
  if(r?.pass!==false) return null;
  const code=Number.isInteger(r.exit)?'，退出码 '+r.exit:'';
  switch(r.kind) {
    case 'failed': return {kind:r.kind,message:'当前版本已运行，检查未通过'+code+'。'};
    case 'blocked': return {kind:r.kind,message:'当前版本验收受阻，检查程序未能正常执行。请核对权限、命令和超时。'};
    case 'invalid': return {kind:r.kind,message:'当前版本检查报告无效。请核对平铺 TAP、跳过项和已登记用例。'};
    default: return null;
  }
}
function evidence(p,snap,since=0) {
  const r=currentReceipt(p,snap,since);
  if(r?.pass!==true || !Number.isInteger(r.count) || r.count<1) return null;
  return r.contract ? '已登记检查通过 · '+r.count+' 项 · '+r.label :
    '临时报告 · '+r.count+' 项 · '+r.label+'（未登记，仅覆盖本次用例）';
}
function describe(argv) {
  const name=path.basename(argv[0]).replace(/\.(exe|cmd)$/i,'').replace(/[^\w.-]/g,'?').slice(0,48);
  const safe=/^(test|tests|check|build|lint|typecheck|ci|verify|run|--test|--test-reporter=tap|--reporter=tap-flat|--prefix|frontend|backend|[\w.-]*\.(?:cjs|mjs|js|py|sh))$/i;
  const tokens=[name];
  for(const value of argv.slice(1)){
    if(!safe.test(value)||value.length>60||tokens.length>=7){tokens.push('…');break;}
    tokens.push(value);
  }
  return tokens.join(' ');
}
function launch([program,...args],options) {
  const tool=path.parse(program).name.toLowerCase();
  if (['cmd','command','bash','sh','zsh','powershell','pwsh'].includes(tool))
    throw Error('请直接运行测试程序或项目脚本，不要包装在命令解释器中。');
  const result=spawnSync(program,args,options);
  if (process.platform!=='win32' || !/^(npm|pnpm|yarn)(?:\.cmd)?$/i.test(program) ||
      !['ENOENT','EINVAL'].includes(result.error?.code)) return result;
  // Windows .cmd fallback: the shell sees fixed tokens and a restricted relative path only.
  const rest=args[0]==='--prefix' ? args.slice(2) : args;
  if ((args[0]==='--prefix' && (!args[1] || !/^[\w-]+(?:[\\/][\w-]+)*$/.test(args[1]))) ||
      !rest.every(a=>/^[a-z]+$/.test(a)) ||
      !/^(?:test|run (?:test|build|check|lint|typecheck|verify|ci))$/.test(rest.join(' ')))
    throw Error('Windows 下请直接运行项目的测试入口，或使用 npm --prefix frontend run verify。');
  return spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows','System32','cmd.exe'),['/d','/c',tool,...args],options);
}
function run(p,argv,automatic=false,register=false) {
  const started=Date.now();
  write(p.receipt,{pass:false,started});
  const saved=register ? null : binding(p);
  if(!Array.isArray(argv)||!argv.length||!argv.every(x=>typeof x==='string')||!argv[0])
    throw Error('缺少检查命令。请用 run -- 命令 参数。');
  if(saved && JSON.stringify(saved.argv)!==JSON.stringify(argv))
    throw Error('本项目已有固定检查，使用 run 执行。其他诊断请在检查器外运行。');
  const tool=path.parse(argv[0]).name;
  if (/^(echo|true|exit|printf|whoami|pwd|git|cat|more|type|tee)$/i.test(tool) ||
      (argv.length===2 && ['--version','-v','-V','--help','-h'].includes(argv[1])) ||
      (/^(node|nodejs)$/i.test(tool) && (argv.length===1 ||
        argv.slice(1).some(arg=>/^(?:--(?:eval|print|check)(?:=|$)|-[cep])/.test(arg)))))
    throw Error('空操作或单独语法检查不能作为验收。请运行实际测试。');
  const before=snapshot(p);
  // A failed attempt is diagnostic only. Never persist stdout, stderr or arbitrary command arguments.
  function reject(kind,error,exit) {
    write(p.receipt,{format:2,pass:false,started,version:before.id,kind,exit,
      contract:saved?digest(JSON.stringify(saved)):null});
    throw error;
  }
  let result;
  try {
    result=launch(argv,{cwd:p.dir,shell:false,windowsHide:true,encoding:'utf8',
      stdio:['ignore','pipe',automatic?'ignore':'inherit'],maxBuffer:32*1024*1024,
      timeout:automatic?80000:undefined});
  } catch(error) { reject('blocked',error); }
  if(result.error) reject('blocked',result.error);
  if(!automatic && result.stdout) process.stdout.write(result.stdout);
  if(result.status!==0) reject(result.status===null?'blocked':'failed',
    Error('检查未通过，退出码 '+(result.status??result.signal)+'。'),result.status);
  const after=snapshot(p);
  if(after.id!==before.id){
    const names=changed(p,before,after);
    throw Error('运行期间工作树变化，结果作废。'+changeSummary(names)+'。核对并发写入或生成文件，待稳定后重验。');
  }
  let cases;
  try {
    cases=collect(result.stdout);
    if(saved) requireCases(saved.cases,cases);
  } catch(error) {
    const failed=/^(?:not ok\b|# fail [1-9])/m.test(result.stdout);
    reject(failed?'failed':'invalid',error);
  }
  const policy=register?{format:2,argv,cases}:saved;
  if(register) write(p.binding,policy);
  const receipt={format:2,pass:true,started,count:cases.length,label:describe(argv),version:before.id,
    contract:policy?digest(JSON.stringify(policy)):null};
  write(p.receipt,receipt);
  return receipt;
}
module.exports={home,read,write,digest,project,snapshot,changed,changeSummary,sensitive,testRisk,binding,evidence,failure,run};
if (require.main===module) {
  try {
    const [mode,sep,...args]=process.argv.slice(2);
    const p=project(process.cwd());
    if(!p) throw Error('当前目录没有 Git 工作树，请直接运行项目检查并手工核验。');
    if(mode==='status'){
      const snap=snapshot(p), ok=evidence(p,snap);
      console.log(snap.id.slice(0,12),ok||failure(p,snap)?.message||'缺少当前版本的有效记录');
      if(!ok) process.exitCode=1;
    } else if(mode==='unbind'){
      fs.rmSync(p.binding,{force:true});fs.rmSync(p.receipt,{force:true});
      console.log('已取消登记并清除本项目检查记录。');
    } else if((mode==='run'||mode==='bind') && (sep==='--'||(mode==='run'&&!sep))){
      const argv=sep?args:binding(p)?.argv;
      const r=run(p,argv,false,mode==='bind');
      console.log(r.version.slice(0,12),r.label,r.count+' 项',mode==='bind'?'已登记':r.contract?'已登记检查通过':'临时报告，范围未登记');
    } else throw Error('用法：run [-- 命令 参数] | bind -- 命令 参数 | status | unbind');
  } catch(e) {console.error('UEV：'+e.message);process.exitCode=1;}
}

