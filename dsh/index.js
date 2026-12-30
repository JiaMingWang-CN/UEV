/**
 * UEV (understand, execute, verify) Host bundle plugin for DeepSeek Harness.
 *
 * It registers the three bundled skills, appends the shared response defaults to
 * main-agent system prompts, guards direct destructive Git invocations, exposes
 * the bundled checker as the uev_check tool, and re-verifies worktree changes
 * before each turn closes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { isSubagent, sessionDirectory } from './lib/context.js';
import { registerSkills } from './lib/skills.js';
import { registerCheckerTool, runBoundCheck } from './lib/checker.js';

const require = createRequire(import.meta.url);
const core = require('../hooks/core.cjs');
const policy = require('../hooks/policy.cjs');
const here = path.dirname(fileURLToPath(import.meta.url));

export const name = 'uev-dsh';
export const inject = ['tools'];

const DEFAULTS = Object.freeze({
  guardDestructiveGit: true,
  enforce: true,
  defaults: true,
  skills: true,
  checkerTool: true,
  autoRunBoundChecks: true,
  autoRunTimeoutMs: 90000,
  toolTimeoutMs: 0,
  maxBlocks: 2,
  outputMaxChars: 12000,
});

// Tools whose arguments can carry a direct shell command. run_code program calls
// dispatch through these same tool definitions, so the guard covers them too.
const SHELL_ARGUMENTS = Object.freeze({ bash: 'command', pwsh: 'command', terminal_send: 'text' });

function normalize(raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const boolean = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
  const number = (value, fallback, minimum, integer = false) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) return fallback;
    return integer ? Math.floor(value) : value;
  };
  return {
    guardDestructiveGit: boolean(input.guardDestructiveGit, DEFAULTS.guardDestructiveGit),
    enforce: boolean(input.enforce, DEFAULTS.enforce),
    defaults: boolean(input.defaults, DEFAULTS.defaults),
    skills: boolean(input.skills, DEFAULTS.skills),
    checkerTool: boolean(input.checkerTool, DEFAULTS.checkerTool),
    autoRunBoundChecks: boolean(input.autoRunBoundChecks, DEFAULTS.autoRunBoundChecks),
    autoRunTimeoutMs: number(input.autoRunTimeoutMs, DEFAULTS.autoRunTimeoutMs, 1000),
    toolTimeoutMs: number(input.toolTimeoutMs, DEFAULTS.toolTimeoutMs, 0),
    maxBlocks: number(input.maxBlocks, DEFAULTS.maxBlocks, 1, true),
    outputMaxChars: number(input.outputMaxChars, DEFAULTS.outputMaxChars, 500, true),
  };
}

function usageText(config) {
  const verification = config.checkerTool
    ? 'After changes, call uev_check with action run for a registered project, or action run plus command for a real test runner that prints flat TAP 13/14.'
    : 'After changes, run node <checker> run -- <test runner that prints flat TAP 13/14>.';
  return 'Use the execute skill for delivery and the verify skill for acceptance. Run the understand skill only when the user explicitly invokes it to calibrate preferences, goals or rules. Keep discussions read-only. ' + verification;
}

// A user-role steering notice, shaped like the messages DSH's own plugins inject.
function noticeMessage(text) {
  const summary = text.length > 120 ? text.slice(0, 119) + '…' : text;
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    source: Object.freeze({ kind: 'uev', form: 'notice', summary }),
  });
}

// Capture the worktree baseline before the model acts, once per turn, and add a
// project when the session changes its working directory during the turn.
function captureTurn(ctx, payload) {
  const { agent, turn, step } = payload || {};
  if (!agent || isSubagent(agent)) return;
  const session = agent.session;
  const sessionId = session?.id;
  if (!sessionId) return;
  const cwd = sessionDirectory(ctx, session);
  const file = core.turnFile(sessionId, cwd);
  let data = core.check.read(file);
  if (step === 1 && (!data || data.session !== sessionId || data.turn !== turn)) {
    core.check.write(file, core.newTurn(cwd, { session: sessionId, turn }));
    return;
  }
  if (!data || data.session !== sessionId || data.turn !== turn) return;
  if (data.cwd === cwd) return;
  data.cwd = cwd;
  core.trackProject(data, cwd);
  core.check.write(file, data);
}

export function apply(ctx, rawConfig = {}) {
  const config = normalize(rawConfig);

  if (config.guardDestructiveGit) {
    ctx.tools.guard(execution => {
      const field = SHELL_ARGUMENTS[execution?.name];
      if (!field) return undefined;
      const args = execution.arguments;
      const command = args && typeof args === 'object' ? args[field] : undefined;
      if (typeof command !== 'string' || !policy.blocks(command)) return undefined;
      return {
        reason: 'UEV 拦截了可能覆盖历史或丢弃文件的 Git 操作。保留现场，说明影响，不要换命令绕过。',
        info: { name: 'uev-git-guard', code: 'UEV_GIT_GUARD' },
      };
    });
  }

  if (config.checkerTool) registerCheckerTool(ctx, config);

  if (config.skills) {
    ctx.inject(['skills'], scope => registerSkills(scope, path.resolve(here, '..')));
  }

  if (config.defaults) {
    const defaultsText = core.defaults();
    ctx.inject(['systemPrompt'], scope => {
      scope.systemPrompt.section({
        name: 'uev:defaults',
        order: scope.systemPrompt.getSectionOrder('BEHAVIOR_PROGRESS_UPDATES'),
        interpolate: false,
        retirement: 'The UEV defaults no longer apply.',
        text: assembly => {
          const session = assembly?.session;
          if (!session || isSubagent({ session })) return '';
          return defaultsText + '\n\n' + usageText(config) + core.memory.context(sessionDirectory(ctx, session));
        },
      });
    });
  }

  if (!config.enforce) return;

  ctx.on('agent/pre-step', async (payload, next) => {
    try {
      if (!payload?.signal?.aborted) captureTurn(ctx, payload);
    } catch {
      // A snapshot failure must not break the model step; turn-stopping reports it.
    }
    return next();
  });

  ctx.on('agent/turn-stopping', async ({ agent, turn, signal }) => {
    if (isSubagent(agent)) return;
    const session = agent?.session;
    const sessionId = session?.id;
    if (!sessionId) return;
    const file = core.turnFile(sessionId, sessionDirectory(ctx, session));

    // A record left by an earlier, aborted turn must not stand in for this one.
    try {
      const recorded = core.check.read(file);
      if (recorded && (recorded.session !== sessionId || (typeof recorded.turn === 'number' && recorded.turn !== turn))) {
        fs.rmSync(file, { force: true });
      }
    } catch {}

    let outcome;
    try {
      outcome = await core.finishTurn(file, {
        missingNotice: 'UEV 未获取本轮起点，未自动验收。',
        maxBlocks: config.maxBlocks,
        runBound: async p => {
          if (!config.autoRunBoundChecks) throw Error('已登记检查未自动运行（autoRunBoundChecks=false）。');
          await runBoundCheck(p.dir, { signal, timeoutMs: config.autoRunTimeoutMs });
        },
      });
    } catch (error) {
      if (signal?.aborted) return;
      outcome = { action: 'block', reason: 'UEV 检查出错，不能确认完成。' + (error?.message ?? String(error)) };
    }
    if (signal?.aborted || !outcome) return;

    try {
      if (outcome.action === 'block') {
        agent.steer(noticeMessage(outcome.reason));
        return;
      }
      if (outcome.terminated) {
        agent.steer(noticeMessage(outcome.notice + '\n请在最终回复中明确告知用户未通过检查的项目、未验证的范围和阻塞原因。'));
        return;
      }
      if (outcome.warning) {
        // DSH has no user-only notice channel. Re-arm the baseline, then ask the
        // model to relay the warning; any edits it makes while relaying still need
        // fresh verification at the next stop.
        core.check.write(file, core.newTurn(sessionDirectory(ctx, session), { session: sessionId, turn, memoryReminded: true }));
        agent.steer(noticeMessage(outcome.warning + '\n请在回复中明确告知用户需要人工复核的风险与未验证范围。'));
        return;
      }
      if (outcome.notice) ctx.logger?.info?.(outcome.notice);
    } catch {
      // Steering can fail when the agent is being disposed; the turn simply closes.
    }
  });
}
