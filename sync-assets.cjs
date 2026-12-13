// 把根 user.js 主体（去掉元数据块）同步到 Android assets，并同步猴管副本
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;
const src = fs.readFileSync(path.join(ROOT, 'DouyinFireHelper.user.js'), 'utf8');
const META_END = '// ==/UserScript==';
const end = src.indexOf(META_END);
if (end === -1) { console.error('缺少元数据块'); process.exit(1); }
const body = src.slice(end + META_END.length);

const assets = path.join(ROOT, 'Android', 'app', 'src', 'main', 'assets', 'user.js');
fs.writeFileSync(assets, body, 'utf8');
console.log('assets/user.js 已同步', body.length, 'chars');

const mg = path.join(ROOT, '猴管', 'DouyinFireHelper.user.js');
if (fs.existsSync(mg)) {
  fs.writeFileSync(mg, src, 'utf8');
  console.log('猴管副本已同步');
}
