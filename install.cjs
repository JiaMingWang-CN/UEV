'use strict';
const fs = require('node:fs');
const path = require('node:path');
if (process.argv.length!==3 || process.argv[2].startsWith('-')) {
  console.log('用法：node install.cjs <目标技能目录>\n例如：node install.cjs "D:/project/.agents/skills"');
  process.exit(process.argv.length===2 ? 0 : 1);
}
const target = path.resolve(process.argv[2]);
const names = ['understand','execute','verify'];
for (const name of names) {
  const dest=path.join(target,name);
  if (fs.lstatSync(dest,{throwIfNoEntry:false})) {
    console.error('已有同名文件或目录，未安装：'+dest);
    process.exit(1);
  }
}
fs.mkdirSync(target,{recursive:true});
for (const name of names) {
  fs.cpSync(path.join(__dirname,'skills',name),path.join(target,name),
    {recursive:true,force:false,errorOnExist:true});
}
console.log('已复制 understand、execute、verify 到 '+target);
