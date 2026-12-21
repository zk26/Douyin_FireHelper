#!/usr/bin/env node
// ============================================================
// 更新机制验收脚本 —— 14 条断言，全绿才算完成。
//
//   node scripts/verify-update.mjs
//
// 零依赖；只读仓库文件 + 起本地 mock server（第 12、13 条）。
// 任何 FAIL 都会以非零退出码结束。
// ============================================================

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  VERSION_PATH,
  USERJS_SOURCE_PATH,
  USERJS_PUBLIC_PATH,
  META_PATH,
  LATEST_PATH,
  FEEDS,
  FEED_HOSTS,
  EXTRA_CONNECT_HOSTS,
} from './update-config.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const C = require(path.join(ROOT, 'core', 'update-check.js'));

const P = {
  version: path.join(ROOT, VERSION_PATH),
  userjs: path.join(ROOT, USERJS_SOURCE_PATH),
  publicUserjs: path.join(ROOT, USERJS_PUBLIC_PATH),
  meta: path.join(ROOT, META_PATH),
  latest: path.join(ROOT, LATEST_PATH),
  core: path.join(ROOT, 'core', 'update-check.js'),
  winCheck: path.join(ROOT, 'Windows', 'update-check.js'),
  readme: path.join(ROOT, 'README.md'),
  manifest: path.join(ROOT, 'Android', 'app', 'src', 'main', 'AndroidManifest.xml'),
};

const results = [];
function check(id, title, fn) {
  try {
    const detail = fn();
    results.push({ id, title, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ id, title, ok: false, detail: err.message });
  }
}

const read = (p) => fs.readFileSync(p, 'utf8');
const VERSION = read(P.version).trim();
const userjsSrc = read(P.userjs);
const metaSrc = read(P.meta);

// ------------------------------------------------------------
// 元数据工具
// ------------------------------------------------------------
const META_START = '// ==UserScript==';
const META_END = '// ==/UserScript==';

function extractMetaBlock(src, file) {
  const a = src.indexOf(META_START);
  const b = src.indexOf(META_END);
  if (a === -1 || b === -1 || b < a) throw new Error(`${file} 缺少元数据块`);
  return src.slice(a, b + META_END.length);
}

function parseMeta(block) {
  const out = [];
  for (const line of block.split(/\r?\n/)) {
    const m = /^\/\/\s+@(\w+)\s+(.*)$/.exec(line);
    if (m) out.push({ key: m[1], value: m[2].trim() });
  }
  return out;
}

const userMeta = parseMeta(extractMetaBlock(userjsSrc, 'user.js'));
const metaMeta = parseMeta(extractMetaBlock(metaSrc, 'meta.js'));
const getMeta = (list, key) => list.filter((x) => x.key === key).map((x) => x.value);

// ------------------------------------------------------------
// 1. VERSION === latest.json.version
// ------------------------------------------------------------
check(1, 'VERSION 与 latest.json.version 相等', () => {
  const latest = JSON.parse(read(P.latest));
  if (!/^\d+\.\d+\.\d+$/.test(VERSION)) throw new Error(`VERSION 非三段式 SemVer: ${VERSION}`);
  if (latest.version !== VERSION) throw new Error(`latest.json.version=${latest.version} ≠ ${VERSION}`);
  return `v${VERSION}`;
});

// ------------------------------------------------------------
// 2. meta.js @version === user.js @version === VERSION（含根副本）
// ------------------------------------------------------------
check(2, 'meta.js / user.js / 根副本 的 @version 都等于 VERSION', () => {
  const a = getMeta(userMeta, 'version')[0];
  const b = getMeta(metaMeta, 'version')[0];
  const pub = getMeta(parseMeta(extractMetaBlock(read(P.publicUserjs), '根副本')), 'version')[0];
  if (!a) throw new Error('user.js 缺少 @version');
  if (!b) throw new Error('meta.js 缺少 @version');
  if (!pub) throw new Error('根副本缺少 @version');
  if (a !== VERSION) throw new Error(`user.js @version=${a} ≠ ${VERSION}`);
  if (b !== VERSION) throw new Error(`meta.js @version=${b} ≠ ${VERSION}`);
  if (pub !== VERSION) throw new Error(`根副本 @version=${pub} ≠ ${VERSION}`);
  return `${a} / ${b} / ${pub}`;
});

// ------------------------------------------------------------
// 3. @updateURL 是 .meta.js，@downloadURL 是 .user.js，且不相等
// ------------------------------------------------------------
check(3, '@updateURL→.meta.js，@downloadURL→.user.js，二者不同', () => {
  const update = getMeta(userMeta, 'updateURL')[0];
  const download = getMeta(userMeta, 'downloadURL')[0];
  if (!update) throw new Error('缺少 @updateURL');
  if (!download) throw new Error('缺少 @downloadURL');
  if (!/\.meta\.js$/.test(update)) throw new Error(`@updateURL 未以 .meta.js 结尾: ${update}`);
  if (!/\.user\.js$/.test(download)) throw new Error(`@downloadURL 未以 .user.js 结尾: ${download}`);
  if (update === download) throw new Error('@updateURL 与 @downloadURL 相同');
  return 'updateURL≠downloadURL';
});

// ------------------------------------------------------------
// 4. meta.js 与 user.js 元数据逐项一致（除两个 URL 字段）
// ------------------------------------------------------------
check(4, 'meta.js 与主脚本元数据逐项一致（除 @updateURL/@downloadURL）', () => {
  const EXEMPT = new Set(['updateURL', 'downloadURL']);
  const norm = (list) => list.filter((x) => !EXEMPT.has(x.key)).map((x) => `${x.key}=${x.value}`);
  const a = norm(userMeta);
  const b = norm(metaMeta);
  if (a.length !== b.length) throw new Error(`字段数不同: user.js ${a.length} vs meta.js ${b.length}`);
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) throw new Error(`第 ${i + 1} 项不同:\n  user.js: ${a[i]}\n  meta.js: ${b[i]}`);
  }
  return `${a.length} 个字段一致`;
});

// ------------------------------------------------------------
// 5. @connect 覆盖全部源 host
// ------------------------------------------------------------
check(5, '@connect / 更新源 / 适配层白名单 与配置一致', () => {
  const need = [...new Set([...FEED_HOSTS, ...EXTRA_CONNECT_HOSTS])];

  const connects = new Set(getMeta(userMeta, 'connect'));
  const missing = need.filter((h) => !connects.has(h));
  if (missing.length) throw new Error(`缺 @connect: ${missing.join(', ')}`);

  // core 的 FEEDS 必须与配置一致，避免两边各改各的
  const coreFeeds = C.FEEDS.map((f) => `${f.name} ${f.url}`).join(' | ');
  const cfgFeeds = FEEDS.map((f) => `${f.name} ${f.url}`).join(' | ');
  if (coreFeeds !== cfgFeeds) {
    throw new Error(`core FEEDS 与 update-config 不一致:\n  core: ${coreFeeds}\n  cfg:  ${cfgFeeds}`);
  }

  // 原生宿主的 fetch 白名单必须覆盖同一批 host
  const shim = read(path.join(ROOT, 'core', 'gm-shim.js'));
  const m = /var UPDATE_HOSTS = \[([^\]]*)\]/.exec(shim);
  if (!m) throw new Error('gm-shim 缺少 UPDATE_HOSTS');
  const shimHosts = new Set(m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean));
  const shimMissing = need.filter((h) => !shimHosts.has(h));
  if (shimMissing.length) throw new Error(`gm-shim 白名单缺: ${shimMissing.join(', ')}`);

  // Android 端更新源（Updater.kt）必须覆盖同一批 host
  const updaterKt = path.join(ROOT, 'Android', 'app', 'src', 'main', 'java', 'top', 'ikee002', 'douyinfirehelper', 'Updater.kt');
  if (fs.existsSync(updaterKt)) {
    const src = read(updaterKt);
    const miss = FEED_HOSTS.filter((h) => !src.includes(h));
    if (miss.length) throw new Error(`Android Updater 缺更新源 host: ${miss.join(', ')}`);
  }

  return `${need.length} 个 host 全覆盖（@connect / core FEEDS / gm-shim / Android）`;
});

// ------------------------------------------------------------
// 6. latest.json key 集合与冻结 schema 完全一致
// ------------------------------------------------------------
check(6, 'latest.json 字段集合与冻结 schema 完全一致', () => {
  const latest = JSON.parse(read(P.latest));
  const keys = Object.keys(latest).sort().join(',');
  const want = ['android', 'changelog', 'userscript', 'version', 'windows'].join(',');
  if (keys !== want) throw new Error(`顶层 key: ${keys}`);
  for (const k of ['android', 'windows']) {
    const set = Object.keys(latest[k]).sort().join(',');
    // version 为分端版本号（三端可独立演进），可选
    if (set !== 'sha256,url' && set !== 'sha256,url,version') throw new Error(`${k} key: ${set}`);
  }
  // 分端版本合法性：存在时必须是合法三段式 SemVer
  for (const k of ['android', 'windows']) {
    const v = latest[k].version;
    if (v !== undefined && !/^\d+\.\d+\.\d+$/.test(String(v))) throw new Error(`${k}.version 非法: ${v}`);
  }
  const us = Object.keys(latest.userscript).sort().join(',');
  if (us !== 'install,meta') throw new Error(`userscript key: ${us}`);
  if (typeof latest.changelog !== 'string' || !latest.changelog.trim()) throw new Error('changelog 为空');
  return 'schema OK';
});

// ------------------------------------------------------------
// 7. 无串行更新请求：所有请求在同一同步块内发起
// ------------------------------------------------------------
check(7, '更新请求并行发起，不存在 for await / 串行 fallback', () => {
  const core = read(P.core);
  const userjs = read(P.userjs);
  const win = read(P.winCheck);
  for (const [name, src] of [['core', core], ['user.js', userjs], ['Windows/update-check.js', win]]) {
    if (/for\s+await\s*\(/.test(src)) throw new Error(`${name} 出现 for await`);
  }
  // raceLatest 内部不得有 await：一旦有 await，各源就不再是同一同步块发起
  const a = core.indexOf('function raceLatest(');
  const b = core.indexOf('function shouldCheckToday(');
  if (a === -1 || b === -1) throw new Error('core 结构异常，找不到 raceLatest');
  const body = core.slice(a, b);
  if (/\bawait\b/.test(body)) throw new Error('raceLatest 内出现 await（会退化成串行）');
  if (!/feeds\.forEach\(/.test(body)) throw new Error('raceLatest 未在同一同步块遍历 feeds');
  // 两端都必须走同一份竞速实现
  if (!/raceLatest\s*\(/.test(userjs)) throw new Error('user.js 未调用 raceLatest');
  if (!/raceLatest\s*\(/.test(win)) throw new Error('Windows 适配层未调用 raceLatest');
  return '全部请求同块发起';
});

// ------------------------------------------------------------
// 8. 无版本号字符串比较 / 无额外硬编码版本
// ------------------------------------------------------------
check(8, '版本比较为 SemVer 数值比较，无多余硬编码版本号', () => {
  const core = read(P.core);
  if (!/major/.test(core) || !/minor/.test(core) || !/patch/.test(core)) throw new Error('未做数值比较');
  if (/localeCompare\s*\(/.test(core)) throw new Error('出现 localeCompare（字符串比较）');
  if (/>\s*remote\b|\bremote\s*</.test(core)) throw new Error('出现版本字符串大小比较');

  const files = [
    USERJS_SOURCE_PATH,
    'core/update-check.js',
    'Windows/update-check.js',
    'Windows/main.js',
    'scripts/build-version.mjs',
    'scripts/update-config.mjs',
  ];
  const offenders = [];
  for (const rel of files) {
    // 抹掉浏览器 UA（Chrome/120.0.0.0 不是项目版本号）再做扫描
    const src = read(path.join(ROOT, rel)).replace(/Mozilla\/5\.0[^\n'"]*/g, 'UA');
    const literals = src.match(/\b\d+\.\d+\.\d+\b/g) || [];
    for (const lit of literals) {
      if (lit !== VERSION) offenders.push(`${rel}: ${lit}`);
    }
  }
  if (offenders.length) throw new Error(`清单外硬编码版本号: ${offenders.join('; ')}`);
  return `仅 ${VERSION}`;
});

// ------------------------------------------------------------
// 9. 全仓库无明文凭证
// ------------------------------------------------------------
check(9, '全仓库无明文 token / 私钥', () => {
  const SKIP_DIRS = new Set(['.git', 'node_modules', '.gradle', 'build', 'dist', '.mimocode', '.idea', 'release', 'captures']);
  const PATTERNS = [
    /ghp_[A-Za-z0-9]{20,}/,
    /github_pat_[A-Za-z0-9_]{20,}/,
    /gho_[A-Za-z0-9]{20,}/,
    /AKIA[0-9A-Z]{16}/,
    /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /gitee\.com[^\s"']*access_token=/,
  ];
  const hits = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(full); continue; }
      if (!/\.(js|mjs|cjs|json|yml|yaml|md|kt|kts|xml|txt|properties|toml)$/.test(ent.name)) continue;
      if (fs.statSync(full).size > 2 * 1024 * 1024) continue;
      const src = fs.readFileSync(full, 'utf8');
      for (const re of PATTERNS) {
        if (re.test(src)) hits.push(`${path.relative(ROOT, full)} ← ${re}`);
      }
    }
  };
  walk(ROOT);
  if (hits.length) throw new Error(hits.join('; '));
  return '干净';
});

// ------------------------------------------------------------
// 10. README 隐私句 + 不存在指向缺失文件的 Raw 链接
// ------------------------------------------------------------
check(10, 'README 含冻结隐私句，Raw 安装链接均指向真实文件', () => {
  const readme = read(P.readme);
  const frozen = '仅读取公开的版本清单文件，不上传任何本地数据、不携带 Cookie';
  if (!readme.includes(frozen)) throw new Error('缺少冻结隐私句');
  const links = [...readme.matchAll(/raw\.githubusercontent\.com\/[^\s`)"'<>]+/g)].map((m) => m[0].replace(/[.,;)）]+$/, ''));
  if (!links.length) return '隐私句 OK（无 GitHub Raw 链接）';
  for (const link of links) {
    const m = /raw\.githubusercontent\.com\/[^/]+\/[^/]+\/(?:main|master)\/(.+)$/.exec(link);
    if (!m) throw new Error(`无法解析 Raw 链接: ${link}`);
    const rel = decodeURIComponent(m[1]);
    if (!fs.existsSync(path.join(ROOT, rel))) throw new Error(`Raw 链接指向不存在的文件: ${link} → ${rel}`);
  }
  return `${links.length} 条 Raw 链接有效 + 隐私句`;
});

// ------------------------------------------------------------
// 11. Android 只允许「下载 APK → 系统安装器」（非静默安装）；Windows 不直接写运行中的 exe
// （Windows 自更新只允许写「<exe名>.下载中.tmp」临时文件，替换由进程退出后的 PowerShell 助手完成）
// ------------------------------------------------------------
check(11, 'Android 走系统安装器（非静默安装）+ sha256；Windows 不直接写运行中的 exe', () => {
  if (fs.existsSync(P.manifest)) {
    const mf = read(P.manifest);
    if (/REQUEST_INSTALL_PACKAGES/.test(mf)) {
      if (!/FileProvider/.test(mf)) throw new Error('申请了 REQUEST_INSTALL_PACKAGES 却没走 FileProvider');
      if (!/file_paths/.test(mf)) throw new Error('申请了 REQUEST_INSTALL_PACKAGES 却缺少 file_paths 配置');
    }
  }
  const guards = [
    ['Android/app/src/main/java', /PackageInstaller|ACTION_PACKAGE_INSTALL/],
    ['Windows/main.js', /writeFileSync?\s*\(\s*(process\.execPath|app\.getPath\(\s*['"]exe['"]\s*\))/],
  ];
  for (const [rel, re] of guards) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) continue;
    const files = fs.statSync(full).isDirectory()
      ? fs.readdirSync(full, { recursive: true }).filter((f) => /\.(kt|java)$/.test(f)).map((f) => path.join(full, f))
      : [full];
    for (const f of files) {
      if (re.test(read(f))) throw new Error(`${path.relative(ROOT, f)} 命中 ${re}`);
    }
  }
  // Android 安装包必须校验 sha256，并通过系统安装器打开
  const updater = path.join(ROOT, 'Android', 'app', 'src', 'main', 'java', 'top', 'ikee002', 'douyinfirehelper', 'Updater.kt');
  if (fs.existsSync(updater)) {
    const src = read(updater);
    if (!/MessageDigest\.getInstance\("SHA-256"\)/.test(src)) throw new Error('Android 更新缺少 sha256 校验');
    if (!/application\/vnd\.android\.package-archive/.test(src)) throw new Error('Android 更新未走系统安装器');
  }
  // 应用内直更必须校验 sha256，且替换走独立助手（EncodedCommand）
  const mainjs = read(path.join(ROOT, 'Windows', 'main.js'));
  if (!/createHash\('sha256'\)/.test(mainjs)) throw new Error('应用内更新缺少 sha256 校验');
  if (!/-EncodedCommand/.test(mainjs)) throw new Error('应用内更新缺少独立替换助手');
  return '合规';
});

// ------------------------------------------------------------
// 14. Android 注入资产与 core 源一致（v5.4.14 起双端脚本拆分，user.js 为手机端独立源）
// ------------------------------------------------------------
check(14, 'Android assets 与 core 源一致（user.js 已拆分为手机端独立源）', () => {
  const assetsDir = path.join(ROOT, 'Android', 'app', 'src', 'main', 'assets');
  const shim = read(path.join(ROOT, 'core', 'gm-shim.js'));
  if (shim.includes('@DFH_VERSION@')) throw new Error('core/gm-shim.js 版本号占位符未注入');
  if (!new RegExp(`SCRIPT_VERSION = '${VERSION.replace(/\./g, '\\.')}'`).test(shim)) {
    throw new Error(`core/gm-shim.js 版本号 ≠ VERSION=${VERSION}`);
  }
  if (!fs.existsSync(assetsDir)) return 'gm-shim 版本已注入（无 Android assets 目录）';
  // 手机端 assets 的 gm-shim 副本带手机端独立版本号（ANDROID_VERSION），比较前做同规则变换
  const ANDROID_VERSION = (fs.existsSync(path.join(ROOT, 'ANDROID_VERSION'))
    ? read(path.join(ROOT, 'ANDROID_VERSION')).trim() : '') || VERSION;
  const shimForAndroid = shim.replace(
    new RegExp(`SCRIPT_VERSION = '${VERSION.replace(/\./g, '\\.')}'`),
    `SCRIPT_VERSION = '${ANDROID_VERSION.replace(/\./g, '\\.')}'`);
  const expect = {
    'gm-shim.js': shimForAndroid,
    'hookup.js': read(path.join(ROOT, 'core', 'hookup.js')),
  };
  const bad = [];
  for (const [name, content] of Object.entries(expect)) {
    const file = path.join(assetsDir, name);
    if (!fs.existsSync(file)) { bad.push(`${name} 缺失`); continue; }
    if (read(file) !== content) bad.push(`${name} 与源不一致`);
  }
  // 手机端独立源：只查存在与基本完整性（不再与桌面端逐字节一致）
  const mobileUserjs = path.join(assetsDir, 'user.js');
  if (!fs.existsSync(mobileUserjs)) bad.push('user.js（手机端独立源）缺失');
  else if (read(mobileUserjs).length < 1000) bad.push('user.js（手机端独立源）疑似为空');
  if (bad.length) throw new Error(bad.join('; '));
  return 'gm-shim 版本已注入；gm-shim.js / hookup.js 同步；user.js 独立源完整';
});

// ------------------------------------------------------------
// 12. 竞速模拟：源1 3s 超时、源2 立即 200 → 总耗时 < 3000ms 且采纳源2
// ------------------------------------------------------------
async function withServer(handler, fn) {
  const server = http.createServer(handler);
  const sockets = new Set();
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    // 先掐断残余连接（慢源还在等），再关服务器，避免 close 时仍在写响应
    for (const s of sockets) { try { s.destroy(); } catch (_) { /* 忽略 */ } }
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

const fastPayload = {
  version: '99.0.0',
  changelog: 'mock',
  userscript: { meta: 'https://example.com/meta.js', install: 'https://example.com/install.user.js' },
  android: { url: 'https://example.com/a.apk', sha256: '' },
  windows: { url: 'https://example.com/w.zip', sha256: '' },
};

const { fetchRequest } = require(P.winCheck);

// 第 12、13 条是异步用例（要起 mock server），在下面的 runAsyncCases 里执行
const asyncResults = [];
async function checkAsync(id, title, fn) {
  try {
    const detail = await fn();
    asyncResults.push({ id, title, ok: true, detail: detail || '' });
  } catch (err) {
    asyncResults.push({ id, title, ok: false, detail: err.message });
  }
}

async function runAsyncCases() {
  await checkAsync(12, '竞速取最高版本：比本地新立即胜出 / 旧缓存不误判', async () => {
    // 场景 1：快源版本比 floor 新 → 不等慢源，立即采纳
    const fast = await withServer((req, res) => {
      if (req.url === '/slow') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ...fastPayload, version: '1.0.0' }));
        }, 3000);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(fastPayload));
    }, async (base) => {
      const feeds = [
        { name: 'slow', url: `${base}/slow` },
        { name: 'fast', url: `${base}/fast` },
      ];
      const t0 = Date.now();
      const r = await C.raceLatest({ feeds, request: fetchRequest, timeoutMs: 2500, floor: '5.0.0' });
      const elapsed = Date.now() - t0;
      if (!r || !r.ok) throw new Error('竞速未成功');
      if (r.source !== 'fast') throw new Error(`采纳了错误的源: ${r.source}`);
      if (r.latest.version !== '99.0.0') throw new Error('采纳了错误的内容');
      if (elapsed >= 1000) throw new Error(`比本地新却等了 ${elapsed}ms，没有提前胜出`);
      return `${elapsed}ms 采纳 fast`;
    });

    // 场景 2：先到的是 CDN 旧缓存，稍后才有更新版本 → 必须取更新的那个
    const stale = await withServer((req, res) => {
      if (req.url === '/fresh') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(fastPayload));
        }, 600);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ...fastPayload, version: '1.0.0' }));
    }, async (base) => {
      const feeds = [
        { name: 'stale', url: `${base}/stale` },
        { name: 'fresh', url: `${base}/fresh` },
      ];
      const r = await C.raceLatest({ feeds, request: fetchRequest, timeoutMs: 2500, floor: '5.0.0' });
      if (!r || !r.ok) throw new Error('旧缓存场景未成功');
      if (r.source !== 'fresh') throw new Error(`被旧缓存抢先: ${r.source}`);
      if (r.latest.version !== '99.0.0') throw new Error(`取了旧版本 ${r.latest.version}`);
      return '旧缓存未误判';
    });

    // 场景 3：不给 floor 时也必须取最高版本，而不是先到的
    const noFloor = await withServer((req, res) => {
      if (req.url === '/fresh') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(fastPayload));
        }, 400);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ...fastPayload, version: '1.0.0' }));
    }, async (base) => {
      const feeds = [
        { name: 'stale', url: `${base}/stale` },
        { name: 'fresh', url: `${base}/fresh` },
      ];
      const r = await C.raceLatest({ feeds, request: fetchRequest, timeoutMs: 2500 });
      if (!r || !r.ok) throw new Error('无 floor 场景未成功');
      if (r.latest.version !== '99.0.0') throw new Error(`无 floor 时取了旧版本 ${r.latest.version}`);
      return '无 floor 也取最高';
    });

    return `${fast}；${stale}；${noFloor}`;
  });

  await checkAsync(13, '降级：全部源失败 → 静默返回 {ok:false}，不抛异常', async () => {
    const feeds = (base) => [
      { name: 'a', url: `${base}/no-1` },
      { name: 'b', url: `${base}/no-2` },
      { name: 'c', url: `${base}/no-3` },
      { name: 'd', url: `${base}/no-4` },
    ];
    const detail = await withServer((req, res) => {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('boom');
    }, async (base) => {
      const t0 = Date.now();
      const r = await C.raceLatest({ feeds: feeds(base), request: fetchRequest, timeoutMs: 800 });
      const elapsed = Date.now() - t0;
      if (r.ok) throw new Error('全失败却判定成功');
      if (!Array.isArray(r.errors) || r.errors.length !== 4) throw new Error('未收集齐失败原因');
      if (elapsed > 4000) throw new Error(`耗时异常 ${elapsed}ms`);
      return `${elapsed}ms 静默降级（4 源全失败）`;
    });

    // 全失败时脚本必须静默：不得出现弹窗调用
    const userjs = read(P.userjs);
    const seg = userjs.slice(userjs.indexOf('const UpdateService = (() => {'));
    const upd = seg.slice(0, seg.indexOf('})();'));
    if (/\b(alert|confirm|prompt)\s*\(/.test(upd)) throw new Error('更新模块里出现弹窗调用');
    return detail;
  });
}

// ------------------------------------------------------------
// 汇总
// ------------------------------------------------------------
const run = async () => {
  await runAsyncCases();
  const all = [...results, ...asyncResults].sort((a, b) => a.id - b.id);
  const width = String(all.length).length;
  for (const r of all) {
    const tag = r.ok ? 'PASS' : 'FAIL';
    console.log(`[${tag}] #${String(r.id).padStart(width)} ${r.title}${r.detail ? `  → ${r.detail}` : ''}`);
  }
  const failed = all.filter((r) => !r.ok);
  console.log('');
  console.log(`=== verify-update: ${all.length - failed.length}/${all.length} PASS ===`);
  if (failed.length) {
    console.log('未通过：');
    for (const f of failed) console.log(`  #${f.id} ${f.title}\n      ${f.detail}`);
    process.exit(1);
  }
};

run().catch((err) => {
  console.error('verify 自身异常:', err);
  process.exit(2);
});
