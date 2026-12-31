'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const rawArgs = process.argv.slice(2);
const usage = [
  '用法：',
  '  通用技能：node install.cjs <目标技能目录>',
  '    例如：node install.cjs "D:/project/.agents/skills"',
  '  Antigravity 原生插件：node install.cjs --agy [--force] [目标插件目录]',
  '    默认目标：~/.gemini/config/plugins/uev',
  '  Grok Build 终端插件：node install.cjs --grok [--force] [目标插件目录]',
  '    默认目标：~/.grok/plugins/uev',
  '  Grok Build 桌面插件：node install.cjs --cursor [--force] [目标插件目录]',
  '    默认目标：~/.cursor/plugins/uev',
  '  Grok Build 云端代理仓库钩子：node install.cjs --cursor-cloud [--force] [目标仓库目录]',
  '    默认目标：当前目录；写入 .cursor/uev、.cursor/rules/uev-cloud.mdc 并合并 .cursor/hooks.json，需提交到仓库',
  '  Codex 原生插件：node install.cjs --codex [--force] [目标插件目录]',
  '    默认目标：~/.codex/plugins/uev',
].join('\n');

if (rawArgs.length === 0) {
  console.log(usage);
  process.exit(0);
}

function parseFlags(rest) {
  let force = false;
  const positional = [];
  for (const arg of rest) {
    if (arg === '--force') force = true;
    else if (arg.startsWith('-')) {
      console.error(usage);
      process.exit(1);
    } else positional.push(arg);
  }
  if (positional.length > 1) {
    console.error(usage);
    process.exit(1);
  }
  return { force, target: positional[0] };
}

function checkDestination(file, directory) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1))
    throw Error('拒绝覆盖链接或类型冲突的路径：' + file);
}

function checkTree(src, dest) {
  const stat = fs.lstatSync(src);
  if (!stat.isDirectory() && !stat.isFile()) throw Error('插件包含不支持的路径：' + src);
  checkDestination(dest, stat.isDirectory());
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(src)) checkTree(path.join(src, name), path.join(dest, name));
  }
}

function checkPlugin(target, manifest) {
  if (!fs.readdirSync(target).length) return;
  if (path.dirname(manifest) !== '.') checkDestination(path.join(target, path.dirname(manifest)), true);
  const file = path.join(target, manifest);
  checkDestination(file, false);
  const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
  const expected = read(path.join(__dirname, manifest));
  const actual = fs.existsSync(file) && read(file);
  if (actual.name !== 'uev' || actual.hooks !== expected.hooks ||
      actual.repository !== expected.repository || !fs.existsSync(path.join(target,'hooks','core.cjs')))
    throw Error('目标不是此宿主的 UEV 安装目录，未覆盖：' + target);
}

function installPlugin({ flag, aliases, required, managed, defaultTarget, label, after }) {
  if (!aliases.includes(rawArgs[0])) return false;
  const { force, target: given } = parseFlags(rawArgs.slice(1));
  for (const rel of required) {
    if (!fs.existsSync(path.join(__dirname, rel))) {
      console.error('当前包缺少 ' + label + ' 原生插件文件（' + rel + '）。请从源码仓库或对应压缩包运行。');
      process.exit(1);
    }
  }
  const target = given ? path.resolve(given) : defaultTarget;
  if (!force && fs.lstatSync(target, { throwIfNoEntry: false })) {
    console.error('目标目录已存在，未覆盖：' + target + '（如需更新请加 --force）');
    process.exit(1);
  }
  checkDestination(target, true);
  fs.mkdirSync(target, { recursive: true });
  const relative = path.relative(fs.realpathSync(__dirname), fs.realpathSync(target));
  if (!relative || managed.some(rel => rel.split('/')[0] === relative.split(path.sep)[0])) throw Error('目标与插件源文件重叠');
  checkDestination(path.join(target, 'hooks'), true);
  if (force) checkPlugin(target, required[0]);
  // Preflight the whole update before replacing any file. Never remove shared directories.
  const entries = managed.filter(rel => fs.existsSync(path.join(__dirname, rel)));
  for (const rel of entries) checkTree(path.join(__dirname, rel), path.join(target, rel));
  for (const rel of entries) {
    fs.cpSync(path.join(__dirname, rel), path.join(target, rel), { recursive: true, force });
  }
  if (typeof after === 'function') after(target);
  console.log('已安装 UEV ' + label + ' 原生插件到 ' + target);
  return true;
}

if (installPlugin({
  aliases: ['--agy', '--antigravity'],
  required: ['plugin.json', 'hooks.json', path.join('hooks', 'gate.cjs'), path.join('hooks', 'core.cjs'), path.join('hooks', 'policy.cjs')],
  managed: ['plugin.json', 'hooks.json', 'LICENSE', 'README.md', 'hooks/gate.cjs', 'hooks/core.cjs', 'hooks/policy.cjs', 'skills'],
  defaultTarget: path.join(os.homedir(), '.gemini', 'config', 'plugins', 'uev'),
  label: 'Antigravity',
  after: () => console.log('请在 Antigravity 的 Customizations / Plugins 页面查看或开关 UEV。'),
})) process.exit(0);

if (installPlugin({
  aliases: ['--grok', '--grok-tui'],
  required: [path.join('.grok-plugin', 'plugin.json'), path.join('hooks', 'grok.cjs'), path.join('hooks', 'grok-tui.json'), path.join('hooks', 'core.cjs'), path.join('hooks', 'policy.cjs'), path.join('hooks', 'io.cjs')],
  managed: ['.grok-plugin', 'LICENSE', 'README.md', 'hooks', 'skills', 'docs'],
  defaultTarget: path.join(process.env.GROK_HOME && path.isAbsolute(process.env.GROK_HOME) ? process.env.GROK_HOME : path.join(os.homedir(), '.grok'), 'plugins', 'uev'),
  label: 'Grok Build 终端',
  after: () => console.log('请在 ~/.grok/config.toml 的 [plugins].enabled 中加入 uev，再用 grok inspect 确认钩子指向 hooks/grok-tui.json。'),
})) process.exit(0);

if (installPlugin({
  aliases: ['--cursor', '--grok-window'],
  required: [path.join('.cursor-plugin', 'plugin.json'), path.join('hooks', 'grok.cjs'), path.join('hooks', 'grok-window.json'), path.join('hooks', 'core.cjs'), path.join('hooks', 'policy.cjs'), path.join('hooks', 'io.cjs')],
  managed: ['.cursor-plugin', 'plugin.json', 'LICENSE', 'README.md', 'hooks', 'skills', 'docs'],
  defaultTarget: path.join(os.homedir(), '.cursor', 'plugins', 'uev'),
  label: 'Grok Build 桌面',
  after: () => console.log('请在 Grok Build 的 Customize / Plugins 中启用 UEV。云端代理不加载本地插件与 sessionStart，请改用 node install.cjs --cursor-cloud。'),
})) process.exit(0);

// Cloud agents only run repository .cursor/hooks.json and skip sessionStart.
// Install a self-contained runtime under .cursor/uev plus an always-apply rule
// that carries the defaults at turn zero, even in read-only exploratory turns.
if (rawArgs[0] === '--cursor-cloud' || rawArgs[0] === '--grok-cloud') {
  const { force, target: given } = parseFlags(rawArgs.slice(1));
  const repo = given ? path.resolve(given) : process.cwd();
  if (!fs.statSync(repo, { throwIfNoEntry: false })?.isDirectory()) {
    console.error('目标仓库目录不存在：' + repo);
    process.exit(1);
  }
  const bundleDir = path.join(repo, '.cursor', 'uev');
  const markerFile = path.join(bundleDir, 'uev-cloud.json');
  const ruleFile = path.join(repo, '.cursor', 'rules', 'uev-cloud.mdc');
  const hooksFile = path.join(repo, '.cursor', 'hooks.json');
  const bundleRel = '.cursor/uev';
  const hookCmd = 'node "' + bundleRel + '/hooks/grok.cjs"';
  const isOurs = command => typeof command === 'string' && command.includes(bundleRel + '/hooks/grok.cjs');
  const wanted = {
    sessionStart: [{ command: hookCmd, timeout: 20 }],
    beforeSubmitPrompt: [{ command: hookCmd, timeout: 20 }],
    beforeShellExecution: [{ command: hookCmd, timeout: 20, failClosed: true }],
    preToolUse: [{ command: hookCmd, timeout: 20, failClosed: true }],
    stop: [{ command: hookCmd, timeout: 120, loop_limit: 5 }],
  };

  const existingBundle = fs.lstatSync(bundleDir, { throwIfNoEntry: false });
  const existingRule = fs.lstatSync(ruleFile, { throwIfNoEntry: false });
  if (!force && (existingBundle || existingRule)) {
    console.error('目标仓库已安装 UEV 云端钩子，未覆盖：' + repo + '（如需更新请加 --force）');
    process.exit(1);
  }
  if (existingBundle) {
    let marker = null;
    try { marker = JSON.parse(fs.readFileSync(markerFile, 'utf8')); } catch {}
    if (!marker || marker.name !== 'uev') throw Error('拒绝覆盖非 UEV 云端安装目录：' + bundleDir);
  }
  checkDestination(path.join(repo, '.cursor'), true);
  checkDestination(path.join(repo, '.cursor', 'rules'), true);
  checkDestination(bundleDir, true);
  checkDestination(markerFile, false);
  checkDestination(ruleFile, false);
  checkDestination(hooksFile, false);
  if (existingRule && !fs.readFileSync(ruleFile, 'utf8').includes('managed by uev install.cjs --cursor-cloud')) {
    throw Error('已存在非本工具生成的同名规则文件，未覆盖：' + ruleFile);
  }

  let config = { version: 1, hooks: {} };
  if (fs.existsSync(hooksFile)) {
    try { config = JSON.parse(fs.readFileSync(hooksFile, 'utf8')); }
    catch (e) { throw Error('.cursor/hooks.json 不是合法 JSON，未做任何修改：' + e.message); }
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error('.cursor/hooks.json 格式不正确，未做任何修改。');
  }
  if (config.hooks === undefined) config.hooks = {};
  if (!config.hooks || typeof config.hooks !== 'object' || Array.isArray(config.hooks)) throw Error('.cursor/hooks.json 的 hooks 字段不是对象。');
  config.version = config.version || 1;
  for (const [event, entries] of Object.entries(wanted)) {
    const prev = Array.isArray(config.hooks[event]) ? config.hooks[event] : [];
    config.hooks[event] = [...prev.filter(item => !isOurs(item && item.command)), ...entries];
  }

  const defaults = fs.readFileSync(path.join(__dirname, 'skills', 'understand', 'references', 'defaults.md'), 'utf8').trim();
  const usage = 'Use the execute skill for delivery and the verify skill for acceptance. Run the understand skill only when the user explicitly invokes it to calibrate preferences, goals or rules. Keep discussions read-only. After changes run node <checker> run for registered checks, otherwise run -- <test runner with flat TAP output>.';
  const checkerCmd = 'node ' + bundleRel + '/skills/verify/scripts/check.cjs';
  const rule = [
    '---',
    'description: UEV workflow defaults and verification',
    'alwaysApply: true',
    '---',
    '',
    '<!-- managed by uev install.cjs --cursor-cloud -->',
    defaults,
    '',
    usage,
    '',
    'UEV checker command in this repository: `' + checkerCmd + ' run` (use `run -- <test command>` before registering or for unregistered checks).',
    'Skills bundled in this repository: read `' + bundleRel + '/skills/execute/SKILL.md` for delivery and `' + bundleRel + '/skills/verify/SKILL.md` for acceptance. Project memories, when present, live under `memory/`.',
    '',
  ].join('\n');
  const version = (() => {
    try { return JSON.parse(fs.readFileSync(path.join(__dirname, '.cursor-plugin', 'plugin.json'), 'utf8')).version; }
    catch { return '0.0.0'; }
  })();

  for (const rel of ['hooks/grok.cjs', 'hooks/core.cjs', 'hooks/policy.cjs', 'hooks/io.cjs']) {
    checkDestination(path.join(bundleDir, 'hooks'), true);
    checkTree(path.join(__dirname, rel), path.join(bundleDir, rel));
  }
  checkTree(path.join(__dirname, 'skills'), path.join(bundleDir, 'skills'));
  fs.mkdirSync(path.dirname(ruleFile), { recursive: true });
  fs.mkdirSync(bundleDir, { recursive: true });
  for (const rel of ['hooks/grok.cjs', 'hooks/core.cjs', 'hooks/policy.cjs', 'hooks/io.cjs']) {
    const dest = path.join(bundleDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(__dirname, rel), dest);
  }
  fs.cpSync(path.join(__dirname, 'skills'), path.join(bundleDir, 'skills'), { recursive: true, force: true });
  fs.writeFileSync(markerFile, JSON.stringify({ name: 'uev', version }, null, 2) + '\n');
  fs.writeFileSync(ruleFile, rule);
  fs.writeFileSync(hooksFile, JSON.stringify(config, null, 2) + '\n');
  console.log('已安装 UEV 云端代理仓库钩子到 ' + repo);
  console.log('请提交并推送 .cursor/uev、.cursor/rules/uev-cloud.mdc、.cursor/hooks.json 后新建云端会话。');
  console.log('云端 VM 需有 Node.js 18+ 与 git；多仓环境请对每个仓库分别执行本命令。');
  process.exit(0);
}

if (installPlugin({
  aliases: ['--codex'],
  required: [path.join('.codex-plugin', 'plugin.json'), path.join('hooks', 'codex.cjs'), path.join('hooks', 'codex.json'), path.join('hooks', 'core.cjs'), path.join('hooks', 'policy.cjs'), path.join('hooks', 'io.cjs')],
  managed: ['.codex-plugin', 'plugin.json', 'LICENSE', 'README.md', 'hooks', 'skills', 'docs'],
  defaultTarget: path.join(process.env.CODEX_HOME && path.isAbsolute(process.env.CODEX_HOME) ? process.env.CODEX_HOME : path.join(os.homedir(), '.codex'), 'plugins', 'uev'),
  label: 'Codex',
  after: target => {
    console.log('请在 Codex 中启用该插件，并用 /hooks 审查、信任 UEV 钩子。');
    console.log('插件目录：' + target);
  },
})) process.exit(0);

if (rawArgs.length !== 1 || rawArgs[0].startsWith('-')) {
  console.log(usage);
  process.exit(1);
}
const target = path.resolve(rawArgs[0]);
const names = ['understand', 'execute', 'verify'];
for (const name of names) {
  const dest = path.join(target, name);
  if (fs.lstatSync(dest, { throwIfNoEntry: false })) {
    console.error('已有同名文件或目录，未安装：' + dest);
    process.exit(1);
  }
}
fs.mkdirSync(target, { recursive: true });
for (const name of names) {
  fs.cpSync(path.join(__dirname, 'skills', name), path.join(target, name),
    { recursive: true, force: false, errorOnExist: true });
}
console.log('已复制 understand、execute、verify 到 ' + target);
