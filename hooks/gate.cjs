'use strict';
const fs = require('node:fs'), path = require('node:path');
const check = require('../skills/verify/scripts/check.cjs');
const core = require('./core.cjs');
const policy = require('./policy.cjs');
const cli = core.cli;
const output = x => process.stdout.write(JSON.stringify(x) + '\n');

function readStdin(timeoutMs = 1500) {
  return new Promise(resolve => {
    const chunks = [];
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.pause();
      if (typeof process.stdin.unref === 'function') process.stdin.unref();
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const timer = setTimeout(finish, timeoutMs);
    timer.unref();
    process.stdin.on('data', chunk => {
      if (settled) return;
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
      const text = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '').trim();
      if (text.startsWith('{') && text.endsWith('}')) {
        try {
          JSON.parse(text);
          finish();
        } catch {}
      }
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

function resolveCwd(input, isAgy) {
  const candidates = [];
  if (typeof input.cwd === 'string' && input.cwd.trim()) candidates.push(input.cwd.trim());
  if (typeof input.workspaceRoot === 'string' && input.workspaceRoot.trim()) candidates.push(input.workspaceRoot.trim());
  if (isAgy && Array.isArray(input.workspacePaths)) {
    for (const item of input.workspacePaths) {
      if (typeof item === 'string' && item.trim()) candidates.push(item.trim());
    }
  }
  for (const item of candidates) {
    const resolved = path.resolve(item);
    if (fs.existsSync(resolved)) return resolved;
  }
  return '';
}

function isSubagent(input) {
  const convId = typeof input.conversationId === 'string' ? input.conversationId.trim() : '';
  if (!convId) return false;
  const rootId = typeof input.rootConversationId === 'string' ? input.rootConversationId.trim() : '';
  const parentId = typeof input.parentConversationId === 'string' ? input.parentConversationId.trim() : '';
  return Boolean((rootId && rootId !== convId) || (parentId && parentId !== convId));
}

async function runGate(input) {
  const isAgy = typeof input.hookEventName === 'string' && !input.hook_event_name;
  const event = isAgy ? input.hookEventName : input.hook_event_name;
  const sessionId = isAgy ? input.conversationId : (input.session_id || input.sessionId);
  const cwd = resolveCwd(input, isAgy);
  const file = core.turnFile(sessionId, cwd);

  const injectContext = text => {
    if (isAgy) output({ injectSteps: [{ systemMessage: { systemMessage: text } }] });
    else output({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
  };
  const stopBlock = reason => {
    if (isAgy) output({ decision: 'continue', reason });
    else output({ decision: 'block', reason });
  };
  const stopAllow = notice => {
    if (isAgy) output(notice ? { decision: 'allow', reason: notice } : { decision: 'allow' });
    else if (notice) output({ systemMessage: notice });
  };

  function protect(command) {
    if (!policy.blocks(command)) {
      if (isAgy) output({ decision: 'allow' });
      return;
    }
    const reason = 'UEV 拦截了可能覆盖历史或丢弃文件的 Git 操作。保留现场，说明影响，不要换命令绕过。';
    if (isAgy) output({ decision: 'deny', reason });
    else output({ hookSpecificOutput: { hookEventName: event, permissionDecision: 'deny', permissionDecisionReason: reason } });
  }

  function start() {
    if (isAgy && isSubagent(input)) {
      output({});
      return;
    }
    const usage = isAgy
      ? 'Use the execute skill for delivery and the verify skill for acceptance. Run the understand skill only when the user explicitly invokes it to calibrate preferences, goals or rules. Keep discussions read-only. After changes run node <checker> run for registered checks, otherwise run -- <test runner with flat TAP output>.'
      : 'Use uev:execute for delivery and uev:verify for acceptance. Run uev:understand only when the user explicitly invokes it to calibrate preferences, goals or rules. Keep discussions read-only. After changes run node <checker> run for registered checks, otherwise run -- <test runner with flat TAP output>.';
    injectContext(core.defaults() + '\n\n' + usage + core.memory.context(cwd));
  }

  function begin() {
    if (isAgy) {
      if (isSubagent(input)) {
        output({});
        return;
      }
      if (Number(input.invocationNum || 0) > 0) {
        output({});
        return;
      }
      const existing = check.read(file);
      const userText = typeof input.lastUserInput === 'string' ? input.lastUserInput : '';
      if (existing?.continuing && existing.lastUserInput === userText) {
        existing.continuing = false;
        check.write(file, existing);
        output({});
        return;
      }
    }
    const data = core.newTurn(cwd, { lastUserInput: typeof input.lastUserInput === 'string' ? input.lastUserInput : '' });
    check.write(file, data);
    if (data.dir) injectContext('UEV checker ' + JSON.stringify(cli));
    else if (isAgy) output({});
  }

  async function stop() {
    if (isAgy) {
      if (isSubagent(input)) {
        output({ decision: 'allow' });
        return;
      }
      if (input.terminationReason && input.terminationReason !== 'NO_TOOL_CALL') {
        fs.rmSync(file, { force: true });
        output({ decision: 'allow' });
        return;
      }
      if (input.fullyIdle === false) {
        const pending = check.read(file);
        if (pending) {
          pending.continuing = true;
          check.write(file, pending);
        }
        output({ decision: 'allow' });
        return;
      }
    }
    const outcome = await core.finishTurn(file, {
      skipMemory: Boolean(input.agent_id || input.subagentType),
      missingNotice: isAgy ? '' : 'UEV 未获取本轮起点，未自动验收。',
      runBound: (p, argv) => check.run(p, argv, true),
    });
    if (outcome.action === 'block') stopBlock(outcome.reason);
    else stopAllow(outcome.notice);
  }

  try {
    if (event === 'SessionStart') start();
    else if (event === 'PreToolUse') {
      if (isAgy && input.toolCall?.name && input.toolCall.name !== 'run_command') {
        output({ decision: 'allow' });
        return;
      }
      const rawCmd = isAgy
        ? (input.toolCall?.args?.CommandLine ?? input.toolCall?.args?.command ?? '')
        : (input.tool_input?.command ?? input.toolInput?.command ?? '');
      protect(typeof rawCmd === 'string' ? rawCmd : '');
    } else if (event === 'UserPromptSubmit' || event === 'PreInvocation') begin();
    else if (event === 'Stop') await stop();
  } catch (e) {
    if (event === 'PreToolUse') {
      if (isAgy) output({ decision: 'deny', reason: 'UEV 安全检查出错，已拦截该命令。' + e.message });
      else { console.error(e.message); process.exitCode = 2; }
    } else if (event === 'Stop' && !input.stop_hook_active && !input.stopHookActive && !input.continuationActive) {
      stopBlock('UEV 检查出错，不能确认完成。' + e.message);
    } else if (event === 'Stop') {
      stopAllow('UEV 自动检查不可用。' + e.message);
    } else if (isAgy) {
      output({});
    } else {
      output({ systemMessage: 'UEV 自动检查不可用。' + e.message });
    }
  }
}

async function main() {
  const raw = (await readStdin()).replace(/^\uFEFF/, '').trim();
  if (!raw) return;
  const input = JSON.parse(raw);
  await runGate(input);
}

if (require.main === module) {
  main().catch(e => {
    console.error(e.message);
    process.exitCode = 1;
  });
}

module.exports = { runGate };
