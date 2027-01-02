import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sessionDirectory } from './context.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const checkerScript = path.resolve(here, '../../skills/verify/scripts/check.cjs');
const CAPTURE_LIMIT = 2 * 1024 * 1024;
const ACTIONS = Object.freeze(['run', 'bind', 'status', 'unbind']);

function killProcessTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
      killer.on('error', () => {});
    } catch {}
  }
  try { child.kill(); } catch {}
}

/** Run the bundled check.cjs CLI as a child Node process without blocking the Host. */
export function runChecker(args, { cwd, signal, timeoutMs = 0 } = {}) {
  return new Promise(resolve => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let timer;
    let child;
    const onAbort = () => { aborted = true; killProcessTree(child); };
    const finish = (code, extra = {}) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { signal?.removeEventListener?.('abort', onAbort); } catch {}
      resolve({ code: typeof code === 'number' ? code : -1, stdout, stderr, timedOut, aborted, ...extra });
    };
    try {
      child = spawn(process.execPath, [checkerScript, ...args], {
        cwd: cwd || undefined,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      stderr = String(error?.message ?? error);
      finish(-1);
      return;
    }
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; if (stdout.length > CAPTURE_LIMIT) stdout = stdout.slice(-CAPTURE_LIMIT); });
    child.stderr.on('data', chunk => { if (stderr.length < CAPTURE_LIMIT) stderr += chunk; });
    child.on('error', error => { stderr += (stderr ? '\n' : '') + String(error?.message ?? error); finish(-1); });
    child.on('close', (code, exitSignal) => finish(typeof code === 'number' ? code : -1, exitSignal ? { exitSignal } : {}));
    if (signal?.aborted) onAbort();
    else signal?.addEventListener?.('abort', onAbort, { once: true });
    if (timeoutMs > 0) {
      timer = setTimeout(() => { timedOut = true; killProcessTree(child); }, timeoutMs);
      timer.unref?.();
    }
  });
}

function lastLine(text) {
  const lines = String(text || '').trim().split(/\r?\n/).filter(Boolean);
  return (lines[lines.length - 1] || '').replace(/^UEV[：:]\s*/u, '').trim();
}

/** Run the registered check of one project; throw with the CLI's reason on failure. */
export async function runBoundCheck(cwd, { signal, timeoutMs = 0 } = {}) {
  const result = await runChecker(['run'], { cwd, signal, timeoutMs });
  if (result.aborted) throw Error('自动检查已取消。');
  if (result.timedOut) throw Error('自动检查超时（' + Math.round(timeoutMs / 1000) + ' 秒）。');
  if (result.code !== 0) throw Error(lastLine(result.stderr) || ('检查未通过，退出码 ' + result.code + '。'));
}

const example = 'Example: {"action":"run","command":["node","--test","--test-reporter=tap","a.test.js","b.test.js"]}. Use one array item per argument or file, relative to the Git root. Omit command only for registered runs.';

function renderValue(value) {
  const head = value?.ok ? 'ok'
    : value?.action === 'status' ? 'not verified (no valid report, exit code ' + value?.code + ')'
    : 'failed (exit code ' + value?.code + ')';
  const body = typeof value?.output === 'string' ? value.output : '';
  return 'uev_check ' + value?.action + ' · ' + head + (body ? '\n' + body : '');
}

/** Register the uev_check model tool on the Host context. */
export function registerCheckerTool(ctx, config) {
  return ctx.tools.register({
    name: 'uev_check',
    host: 'independent',
    description: 'Run, register, inspect or remove UEV acceptance checks for a Git worktree. A run passes only with a complete flat TAP 13/14 report from the current worktree; exit code 0, syntax checks, shell wrappers and unrelated commands are rejected. Registering locks both the command and its passing cases and runs it automatically at turn end, so use bind only with explicit user approval and never pass secrets. ' + example,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ACTIONS,
          description: 'run executes a check; bind registers a trusted command; status shows whether the current worktree has valid evidence; unbind removes the registration and clears its receipts.',
        },
        command: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description: 'Full argv of a real test command, for example ["node","--test","--test-reporter=tap"]. Required for bind; optional for run, which uses the registered command when omitted.',
        },
        cwd: {
          type: 'string',
          description: 'Git worktree or any directory inside it. Defaults to the session working directory.',
        },
      },
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: renderValue(value) }],
    },
    async execute(args, exec) {
      const action = args?.action;
      if (!ACTIONS.includes(action)) throw Error('invalid action: expected run, bind, status or unbind');
      let command;
      if (args.command !== undefined) {
        if (!Array.isArray(args.command) || args.command.length === 0 || !args.command.every(item => typeof item === 'string' && item.length > 0)) {
          throw Error('command must be a non-empty array of non-empty strings. ' + example);
        }
        if (action !== 'run' && action !== 'bind') throw Error('command is only valid with action run or bind');
        command = args.command;
      }
      if (action === 'bind' && !command) throw Error('bind requires command, the argv to register. ' + example);
      const base = sessionDirectory(ctx, exec?.agent?.session);
      let cwd = base;
      if (typeof args.cwd === 'string' && args.cwd.trim()) cwd = path.resolve(base, args.cwd.trim());
      const stat = fs.statSync(cwd, { throwIfNoEntry: false });
      if (!stat || !stat.isDirectory()) throw Error('cwd is not an existing directory: ' + cwd);
      const cliArgs = [action, ...(command ? ['--', ...command] : [])];
      const result = await runChecker(cliArgs, { cwd, signal: exec.signal, timeoutMs: config.toolTimeoutMs });
      let output = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n');
      if (result.timedOut) output += (output ? '\n' : '') + '检查超时。';
      if (result.aborted) output += (output ? '\n' : '') + '检查已取消。';
      if (action === 'run' && !command && output.includes('缺少检查命令')) output += '\n' + example;
      // Keep the final scope and count even for large TAP suites.
      if (output.length > config.outputMaxChars) {
        const tail = Math.min(1024, Math.ceil(config.outputMaxChars / 2));
        output = output.slice(0, config.outputMaxChars - tail) + '\n…（输出已截断）\n' + output.slice(-tail);
      }
      return { ok: result.code === 0 && !result.timedOut && !result.aborted, action, code: result.code, cwd, output };
    },
  });
}
