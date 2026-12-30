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
].join('\n');

if (rawArgs.length === 0) {
  console.log(usage);
  process.exit(0);
}

const isAgyMode = rawArgs[0] === '--agy' || rawArgs[0] === '--antigravity';
if (isAgyMode) {
  const rest = rawArgs.slice(1);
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
  const required = ['plugin.json', 'hooks.json', path.join('hooks', 'gate.cjs'), path.join('hooks', 'core.cjs'), path.join('hooks', 'policy.cjs')];
  for (const rel of required) {
    if (!fs.existsSync(path.join(__dirname, rel))) {
      console.error('当前包缺少 Antigravity 原生插件文件（' + rel + '）。请从源码仓库或 uev-antigravity 压缩包运行。');
      process.exit(1);
    }
  }
  const target = positional[0]
    ? path.resolve(positional[0])
    : path.join(os.homedir(), '.gemini', 'config', 'plugins', 'uev');
  const managed = ['plugin.json', 'hooks.json', 'LICENSE', 'README.md', 'hooks', 'skills'];
  if (!force && fs.lstatSync(target, { throwIfNoEntry: false })) {
    console.error('目标目录已存在，未覆盖：' + target + '（如需更新请加 --force）');
    process.exit(1);
  }
  fs.mkdirSync(target, { recursive: true });
  if (force) {
    for (const rel of managed) {
      fs.rmSync(path.join(target, rel), { recursive: true, force: true });
    }
  }
  for (const rel of ['plugin.json', 'hooks.json', 'LICENSE', 'README.md']) {
    const src = path.join(__dirname, rel);
    if (fs.existsSync(src)) fs.cpSync(src, path.join(target, rel), { force: true });
  }
  fs.mkdirSync(path.join(target, 'hooks'), { recursive: true });
  for (const rel of ['gate.cjs', 'core.cjs', 'policy.cjs']) {
    fs.cpSync(path.join(__dirname, 'hooks', rel), path.join(target, 'hooks', rel), { force: true });
  }
  fs.cpSync(path.join(__dirname, 'skills'), path.join(target, 'skills'), { recursive: true, force: true });
  console.log('已安装 UEV Antigravity 原生插件到 ' + target);
  console.log('请在 Antigravity 的 Customizations / Plugins 页面查看或开关 UEV。');
  process.exit(0);
}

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
