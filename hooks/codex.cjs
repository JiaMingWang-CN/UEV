'use strict';
// Codex CLI / Codex agent hook adapter. Speaks the native PascalCase hook
// protocol documented for Codex: SessionStart, UserPromptSubmit, PreToolUse, Stop.
const check = require('../skills/verify/scripts/check.cjs');
const core = require('./core.cjs');
const policy = require('./policy.cjs');
const { readStdin, resolveCwd } = require('./io.cjs');
const cli = core.cli;
const output = x => process.stdout.write(JSON.stringify(x) + '\n');

function isSubagent(input) {
  return Boolean(input.agent_id || input.agent_type);
}

function commandOf(input) {
  const raw = input.tool_input;
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw.command === 'string') return raw.command;
  return '';
}

async function runCodex(input) {
  const event = input.hook_event_name;
  const sessionId = input.session_id;
  const cwd = resolveCwd(input);
  const file = core.turnFile(sessionId, cwd);

  const injectContext = text => {
    output({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
  };
  const stopBlock = reason => output({ decision: 'block', reason });
  const stopAllow = notice => output(notice ? { systemMessage: notice } : {});

  function protect(command) {
    if (!policy.blocks(command)) {
      output({});
      return;
    }
    output({
      hookSpecificOutput: {
        hookEventName: event,
        permissionDecision: 'deny',
        permissionDecisionReason: 'UEV 拦截了可能覆盖历史或丢弃文件的 Git 操作。保留现场，说明影响，不要换命令绕过。',
      },
    });
  }

  function start() {
    if (isSubagent(input)) {
      output({});
      return;
    }
    const usage = 'Use the execute skill for delivery and the verify skill for acceptance. Run the understand skill only when the user explicitly invokes it to calibrate preferences, goals or rules. Keep discussions read-only. After changes run node <checker> run for registered checks, otherwise run -- <test runner with flat TAP output>.';
    injectContext(core.defaults() + '\n\n' + usage + core.memory.context(cwd));
  }

  function begin() {
    if (isSubagent(input)) {
      output({});
      return;
    }
    const data = core.newTurn(cwd, { lastUserInput: typeof input.prompt === 'string' ? input.prompt : '' });
    check.write(file, data);
    if (data.dir) injectContext('UEV checker ' + JSON.stringify(cli));
    else output({});
  }

  async function stop() {
    if (isSubagent(input)) {
      stopAllow();
      return;
    }
    const outcome = await core.finishTurn(file, {
      skipMemory: isSubagent(input),
      missingNotice: 'UEV 未获取本轮起点，未自动验收。',
      runBound: (p, argv) => check.run(p, argv, true),
    });
    if (outcome.action === 'block') stopBlock(outcome.reason);
    else stopAllow(outcome.notice);
  }

  try {
    if (event === 'SessionStart') start();
    else if (event === 'PreToolUse') {
      const tool = typeof input.tool_name === 'string' ? input.tool_name : '';
      if (tool && tool !== 'Bash') {
        output({});
        return;
      }
      protect(commandOf(input));
    } else if (event === 'UserPromptSubmit') begin();
    else if (event === 'Stop') await stop();
    else output({});
  } catch (e) {
    if (event === 'PreToolUse') {
      console.error(e.message);
      process.exitCode = 2;
    } else if (event === 'Stop' && !input.stop_hook_active) {
      stopBlock('UEV 检查出错，不能确认完成。' + e.message);
    } else if (event === 'Stop') {
      stopAllow('UEV 自动检查不可用。' + e.message);
    } else {
      output({ systemMessage: 'UEV 自动检查不可用。' + e.message });
    }
  }
}

async function main() {
  const raw = (await readStdin()).replace(/^\uFEFF/, '').trim();
  if (!raw) return;
  await runCodex(JSON.parse(raw));
}

if (require.main === module) {
  main().catch(e => {
    console.error(e.message);
    process.exitCode = 1;
  });
}

module.exports = { runCodex };
