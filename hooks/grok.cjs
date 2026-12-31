'use strict';
// Grok Build hook adapter for both native surfaces:
// - Terminal UI: PascalCase events, Claude-like stdin/stdout
// - Agents Window: camelCase events, permission / followup_message protocol
const fs = require('node:fs');
const check = require('../skills/verify/scripts/check.cjs');
const core = require('./core.cjs');
const policy = require('./policy.cjs');
const { readStdin, resolveCwd } = require('./io.cjs');
const output = x => process.stdout.write(JSON.stringify(x) + '\n');

const WINDOW_EVENTS = new Set([
  'sessionStart', 'sessionEnd', 'beforeSubmitPrompt', 'beforeShellExecution',
  'preToolUse', 'stop', 'subagentStart', 'subagentStop',
]);

function eventOf(input) {
  if (typeof input.hook_event_name === 'string' && input.hook_event_name) return input.hook_event_name;
  if (typeof input.hookEventName === 'string' && input.hookEventName) {
    const snake = input.hookEventName;
    const mapped = {
      session_start: 'SessionStart',
      user_prompt_submit: 'UserPromptSubmit',
      pre_tool_use: 'PreToolUse',
      stop: 'Stop',
    };
    return mapped[snake] || snake;
  }
  return '';
}

function isWindow(input, event) {
  if (WINDOW_EVENTS.has(event)) return true;
  if (typeof input.cursor_version === 'string') return true;
  if (typeof input.conversation_id === 'string' && !input.sessionId && !input.session_id) return true;
  return false;
}

function sessionOf(input) {
  return input.sessionId || input.session_id || input.conversation_id || '';
}

function isSubagent(input) {
  if (typeof input.subagentType === 'string' && input.subagentType) return true;
  if (typeof input.parent_conversation_id === 'string' && input.parent_conversation_id) return true;
  const conv = typeof input.conversation_id === 'string' ? input.conversation_id : '';
  const root = typeof input.rootConversationId === 'string' ? input.rootConversationId : '';
  return Boolean(root && conv && root !== conv);
}

function commandOf(input, window) {
  if (window && typeof input.command === 'string') return input.command;
  const bags = [input.toolInput, input.tool_input];
  for (const bag of bags) {
    if (typeof bag === 'string') return bag;
    if (bag && typeof bag.command === 'string') return bag.command;
  }
  return '';
}

function toolNameOf(input) {
  return input.toolName || input.tool_name || '';
}

function isShellTool(name) {
  return !name || /^(Bash|Shell|run_terminal_command|PowerShell)$/i.test(name);
}

function usageText() {
  return 'Use the execute skill for delivery and the verify skill for acceptance. Run the understand skill only when the user explicitly invokes it to calibrate preferences, goals or rules. Keep discussions read-only. After changes run node <checker> run for registered checks, otherwise run -- <test runner with flat TAP output>.';
}

async function runGrok(input) {
  const event = eventOf(input);
  const window = isWindow(input, event);
  const sessionId = sessionOf(input);
  const cwd = resolveCwd(input);
  const file = core.turnFile(sessionId, cwd);
  const denyReason = 'UEV 拦截了可能覆盖历史或丢弃文件的 Git 操作。保留现场，说明影响，不要换命令绕过。';

  function inject(text) {
    if (window) output({ additional_context: text });
    else output({ hookSpecificOutput: { hookEventName: event === 'session_start' ? 'SessionStart' : event, additionalContext: text } });
  }

  function allowPrompt() {
    if (window) output({ continue: true });
    else output({});
  }

  function allowTool() {
    if (window) output({ permission: 'allow' });
    else output({ decision: 'allow' });
  }

  function denyTool() {
    if (window) output({ permission: 'deny', user_message: denyReason, agent_message: denyReason });
    else output({ decision: 'deny', reason: denyReason });
  }

  function stopBlock(reason) {
    if (window) {
      // Remember the exact follow-up so its beforeSubmitPrompt (if fired)
      // keeps the original baseline instead of snapshotting mid-turn edits.
      const data = check.read(file);
      if (data) {
        data.followup = reason;
        check.write(file, data);
      }
      output({ followup_message: reason });
    } else output({ decision: 'block', reason });
  }

  function stopAllow(notice) {
    // TUI Stop additionalContext keeps the agent working, so success notices
    // go to stderr. Agents Window stop has no notice field besides follow-up.
    if (notice) console.error(notice);
    output({});
  }

  function start() {
    if (isSubagent(input)) {
      output({});
      return;
    }
    inject(core.defaults() + '\n\n' + usageText() + '\n\nUEV checker ' + JSON.stringify(core.cli) + core.memory.context(cwd));
  }

  function begin() {
    if (isSubagent(input)) {
      allowPrompt();
      return;
    }
    const prompt = typeof input.prompt === 'string' ? input.prompt
      : typeof input.lastUserInput === 'string' ? input.lastUserInput : '';
    if (window) {
      const existing = check.read(file);
      if (existing && existing.continuing && existing.followup && prompt === existing.followup) {
        existing.continuing = false;
        delete existing.followup;
        if (input.generation_id) existing.generationId = input.generation_id;
        check.write(file, existing);
        allowPrompt();
        return;
      }
      // Multi-repo workspaces run one beforeSubmitPrompt per repo for the same
      // prompt. Keep each repo's baseline instead of overwriting the last one.
      if (existing && !existing.continuing && input.generation_id && existing.generationId === input.generation_id) {
        if (core.trackProject(existing, cwd)) check.write(file, existing);
        allowPrompt();
        return;
      }
    }
    const data = core.newTurn(cwd, { lastUserInput: prompt });
    if (window && input.generation_id) data.generationId = input.generation_id;
    check.write(file, data);
    if (window) {
      // Agents Window beforeSubmitPrompt cannot inject model context.
      allowPrompt();
      return;
    }
    // Terminal UI discards stdout from an allowing UserPromptSubmit hook.
    // The baseline is still recorded; defaults were offered at SessionStart.
    output({});
  }

  function protect() {
    if (window && !isSubagent(input)) {
      // Cloud hooks skip read-only turns, so the first hook to run in a
      // writable environment may fire after beforeSubmitPrompt. Snapshot
      // lazily before the first tool call in that case, and track extra repos.
      const existing = check.read(file);
      if (existing) {
        if (core.trackProject(existing, cwd)) check.write(file, existing);
      } else {
        const created = core.newTurn(cwd, { lastUserInput: '' });
        if (input.generation_id) created.generationId = input.generation_id;
        check.write(file, created);
      }
    }
    const name = toolNameOf(input);
    if (!isShellTool(name) && event !== 'beforeShellExecution') {
      allowTool();
      return;
    }
    const command = commandOf(input, window || event === 'beforeShellExecution');
    if (policy.blocks(command)) denyTool();
    else allowTool();
  }

  async function stop() {
    if (isSubagent(input)) {
      stopAllow();
      return;
    }
    if (window) {
      if (input.status && input.status !== 'completed') {
        fs.rmSync(file, { force: true });
        output({});
        return;
      }
    } else {
      if (input.reason && input.reason !== 'end_turn') {
        output({});
        return;
      }
      const pending = Array.isArray(input.backgroundTasks) ? input.backgroundTasks : [];
      if (pending.length) {
        const current = check.read(file);
        if (current) {
          current.continuing = true;
          check.write(file, current);
        }
        output({});
        return;
      }
    }
    const outcome = await core.finishTurn(file, {
      skipMemory: isSubagent(input),
      missingNotice: window ? '' : 'UEV 未获取本轮起点，未自动验收。',
      runBound: (p, argv) => check.run(p, argv, true),
    });
    if (outcome.action === 'block') stopBlock(outcome.reason);
    else stopAllow(outcome.notice);
  }

  try {
    if (event === 'SessionStart' || event === 'sessionStart') start();
    else if (event === 'UserPromptSubmit' || event === 'beforeSubmitPrompt') begin();
    else if (event === 'PreToolUse' || event === 'preToolUse' || event === 'beforeShellExecution') protect();
    else if (event === 'Stop' || event === 'stop') await stop();
    else if (window) output({});
    else output({});
  } catch (e) {
    if (event === 'PreToolUse' || event === 'preToolUse' || event === 'beforeShellExecution') {
      if (window) output({ permission: 'deny', user_message: 'UEV 安全检查出错，已拦截该命令。', agent_message: 'UEV 安全检查出错，已拦截该命令。' + e.message });
      else {
        console.error(e.message);
        process.exitCode = 2;
      }
    } else if ((event === 'Stop' || event === 'stop') && !input.stopHookActive && !input.stop_hook_active) {
      stopBlock('UEV 检查出错，不能确认完成。' + e.message);
    } else if (event === 'Stop' || event === 'stop') {
      stopAllow('UEV 自动检查不可用。' + e.message);
    } else if (window && (event === 'beforeSubmitPrompt')) {
      output({ continue: true });
    } else {
      output({});
    }
  }
}

async function main() {
  const raw = (await readStdin()).replace(/^\uFEFF/, '').trim();
  if (!raw) return;
  await runGrok(JSON.parse(raw));
}

if (require.main === module) {
  main().catch(e => {
    console.error(e.message);
    process.exitCode = 1;
  });
}

module.exports = { runGrok };
