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
  after: () => console.log('请在 Grok Build 的 Customize / Plugins 中启用 UEV。云端代理不会运行 sessionStart。'),
})) process.exit(0);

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
