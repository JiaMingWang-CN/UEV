'use strict';
const fs=require('node:fs'), path=require('node:path');
const check=require('../skills/verify/scripts/check.cjs');
const cli=path.resolve(__dirname,'../skills/verify/scripts/check.cjs');
const input=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''));
const event=input.hook_event_name;
const output=x=>console.log(JSON.stringify(x));
const file=path.join(check.home,'turns',check.digest(input.session_id || input.cwd)+'.json');

function protect(command) {
  // Deliberately limited to direct destructive Git invocations. Not a shell parser.
  const risky=/(?:^|[;&|\r\n])\s*git(?:\.exe)?\s+(?:push\b[^\r\n;&|]*\s(?:--force(?:-with-lease)?(?:=\S+)?|-f|\+\S+)(?=\s|$|[;&|])|reset\b[^\r\n;&|]*\s--hard\b|clean\b[^\r\n;&|]*\s(?:--force|-[a-zA-Z]*f[a-zA-Z]*)\b)/i;
  const blocked=command.split(/[;&|\r\n]/).some(part=>{
    if (!risky.test(part)) return false;
    // Only exempt standalone flags before the path separator in simple previews.
    const flags=part.split(/\s+--(?:\s|$)/,1)[0].trim().split(/\s+/);
    if (flags[1]==='reset' || /['"$\x60\\]/.test(part)) return true;
    return !flags.some(arg=>arg==='--dry-run'||arg==='-n'||(flags[1]==='clean'&&/^-[dfinqxX]*n[dfinqxX]*$/.test(arg)));
  });
  if (blocked) output({hookSpecificOutput:{hookEventName:event,permissionDecision:'deny',
    permissionDecisionReason:'UEV 拦截了可能覆盖历史或丢弃文件的 Git 操作。保留现场，说明影响，不要换命令绕过。'}});
}
function start() {
  const defaults=fs.readFileSync(path.join(__dirname,'../skills/understand/references/defaults.md'),'utf8').trim();
  const usage='Use uev:execute for delivery and uev:verify for acceptance. Run uev:understand only when the user explicitly invokes it to calibrate preferences, goals or rules. Keep discussions read-only. After changes run node <checker> run for registered checks, otherwise run -- <test runner with flat TAP output>.';
  output({hookSpecificOutput:{hookEventName:event,additionalContext:defaults+'\n\n'+usage}});
}
function begin() {
  const p=check.project(input.cwd);
  const data={cwd:input.cwd, dir:p?.dir, start:Date.now(), blocks:0, base:p?check.snapshot(p,true):null,
    policy:p?check.digest(JSON.stringify(check.read(p.binding))):null};
  check.write(file,data);
  if (p) output({hookSpecificOutput:{hookEventName:event,additionalContext:'UEV checker '+JSON.stringify(cli)}});
}
function fail(data,why) {
  if (data.blocks>=2) {
    fs.rmSync(file,{force:true});
    output({systemMessage:'UEV 未通过，终止自动重试。'+why});
    return;
  }
  data.blocks++; check.write(file,data);
  output({decision:'block',reason:'UEV 未通过。'+why+' 不要跳过或放宽检查。若用户要求暂停、条件不具备或已无法推进，请明确报告未验证和阻塞原因。'});
}
function stop() {
  const data=check.read(file);
  if (!data) return output({systemMessage:'UEV 未获取本轮起点，未自动验收。'});
  const p=check.project(data.dir||data.cwd);
  const done=()=>fs.rmSync(file,{force:true});
  if (!p && !data.dir) return done();
  if (!p || (data.dir&&data.dir!==p.dir)) return fail(data,'原工作树不可用。');
  const scan=check.snapshot(p,true);
  if (data.base?.id===scan.id) return done();
  const names=check.changed(p,data.base||{head:'',files:{}},scan);
  if(data.policy && data.policy!==check.digest(JSON.stringify(check.read(p.binding)))) {
    done();
    return output({systemMessage:'UEV 待复核。本轮更改了验收基线，不能据此证明原目标已达成。'});
  }
  const saved=check.binding(p);
  const sensitive=names.some(check.sensitive);
  if (!saved && !sensitive && names.length && names.every(x=>/\.(md|rst)$/i.test(x))) return done();
  const caution=sensitive?'本轮涉及测试或验收文件，请核对删测、跳过和放宽断言。':'';
  const snap=scan.partial ? check.snapshot(p) : scan;
  let evidence=check.evidence(p,snap,data.start);
  if (!evidence) {
    if (!saved) return fail(data,caution+'缺少当前版本的完整测试报告。请运行 node '+JSON.stringify(cli)+' run -- <实际测试命令及平铺 TAP 参数>。不支持时说明未自动验证的范围。');
    try { check.run(p,saved.argv,true); }
    catch(e) {return fail(data,caution+e.message+' 运行 node '+JSON.stringify(cli)+' run 查看输出。');}
    evidence=check.evidence(p,snap,data.start);
    if (!evidence) return fail(data,'运行过程中版本或登记信息变化，请重新核验。');
  }
  if (sensitive && check.testRisk(p,data.base?.head,names)) {
    const why='可能有测试删除、新增跳过、断言变更或检查范围不完整，需人工复核。';
    if(data.warned!==snap.id) {
      data.warned=snap.id;
      return fail(data,why+' 核对原需求与变更，恢复无理由削弱的覆盖。');
    }
    done();
    return output({systemMessage:'⚠️ UEV 待复核 · '+snap.id.slice(0,12)+'。'+why});
  }
  done();
  output({systemMessage:'UEV '+evidence+' · '+snap.id.slice(0,12)+'。'+caution});
}
try {
  if (event==='SessionStart') start();
  else if (event==='PreToolUse') protect(input.tool_input?.command||'');
  else if (event==='UserPromptSubmit') begin();
  else if (event==='Stop') stop();
} catch(e) {
  if(event==='PreToolUse') {console.error(e.message);process.exitCode=2;}
  else if(event==='Stop'&&!input.stop_hook_active) output({decision:'block',reason:'UEV 检查出错，不能确认完成。'+e.message});
  else output({systemMessage:'UEV 自动检查不可用。'+e.message});
}
