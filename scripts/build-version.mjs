#!/usr/bin/env node
// ============================================================
// 版本注入 + 发布产物生成
//
//   node scripts/build-version.mjs          # 注入并校验
//   node scripts/build-version.mjs --check  # 只校验，不写文件
//   node scripts/build-version.mjs --release-urls  # 额外把 Windows 直链 + sha256 写进 latest.json
//                                                # （只能在 Release 已存在之后跑）
//
// 唯一真源：根目录 VERSION。本脚本负责把它注入到各端源码，并生成两份发布产物：
//   1. 猴管/DouyinFireHelper.user.js  的 // @version
//   2. 根目录 DouyinFireHelper.user.js（生成的公开副本，逐字节等于上面那份）
//   3. update/DouyinFireHelper.meta.js（元数据头，从上面的脚本原样提取）
//   4. update/latest.json（冻结 schema）
//   5. Android/app/build.gradle.kts   的 versionName / versionCode
//   6. Windows/package.json 的 version，Windows/main.js 的标题与托盘提示
//
// 另外把 core/update-check.js 内联进 user.js 的标记区，保证「唯一算法实现」
// 同时被油猴端和 Windows 端使用。
//
// 还负责把 gm-shim.js / hookup.js 同步到 Android/app/src/main/assets。
// 注意：Android 的 user.js 是手机端独立源（v5.4.14 起双端脚本拆分），不再由桌面源生成。
//
// 零依赖：只用 Node 内置模块。
// ============================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  GITHUB,
  VERSION_PATH,
  USERJS_SOURCE_PATH,
  USERJS_PUBLIC_PATH,
  META_PATH,
  LATEST_PATH,
  cdnRaw,
  githubReleasePage,
} from './update-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK_ONLY = process.argv.includes('--check');
// 直链 + sha256 只能在 Release 已经存在之后写，否则「现在更新」会 404
const RELEASE_URLS = process.argv.includes('--release-urls');

const P = {
  version: path.join(ROOT, VERSION_PATH),
  userjs: path.join(ROOT, USERJS_SOURCE_PATH),
  publicUserjs: path.join(ROOT, USERJS_PUBLIC_PATH),
  meta: path.join(ROOT, META_PATH),
  latest: path.join(ROOT, LATEST_PATH),
  core: path.join(ROOT, 'core', 'update-check.js'),
  gmShim: path.join(ROOT, 'core', 'gm-shim.js'),
  hookup: path.join(ROOT, 'core', 'hookup.js'),
  androidAssets: path.join(ROOT, 'Android', 'app', 'src', 'main', 'assets'),
  gradle: path.join(ROOT, 'Android', 'app', 'build.gradle.kts'),
  pkg: path.join(ROOT, 'Windows', 'package.json'),
  mainjs: path.join(ROOT, 'Windows', 'main.js'),
  indexHtml: path.join(ROOT, 'Windows', 'renderer', 'index.html'),
  readme: path.join(ROOT, 'README.md'),
};

const CORE_START = '/* <<<DFH_UPDATE_CORE>>> */';
const CORE_END = '/* <<<END_DFH_UPDATE_CORE>>> */';

const errors = [];
const changed = [];

// ------------------------------------------------------------
// 0. 读 VERSION
// ------------------------------------------------------------
function readVersion() {
  const raw = fs.readFileSync(P.version, 'utf8').trim();
  if (!/^\d+\.\d+\.\d+$/.test(raw)) {
    console.error(`[FAIL] VERSION 不是合法的 三段式 SemVer: "${raw}"`);
    process.exit(1);
  }
  return raw;
}

/** 手机端独立版本号：根目录 ANDROID_VERSION 文件，缺省回落 VERSION（三端可独立发版） */
function readAndroidVersion(desktopVersion) {
  const file = path.join(ROOT, 'ANDROID_VERSION');
  const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
  if (!raw) return desktopVersion;
  if (!/^\d+\.\d+\.\d+$/.test(raw)) {
    console.error(`[FAIL] ANDROID_VERSION 不是合法的 三段式 SemVer: "${raw}"`);
    process.exit(1);
  }
  return raw;
}

/** versionCode 规则：major*10000 + minor*100 + patch */
function toVersionCode(v) {
  // 历史惯例：versionCode = major*10000 + minor*100 + patch*10（5.6.3→50630）。
  // 已发布 APK 均按此公式（50610/50620/50630），不能改成 a*10000+b*100+c，
  // 否则后续版本的 versionCode 会小于已装版本，应用内更新会被系统当成降级拒绝
  const [a, b, c] = v.split('.').map(Number);
  return a * 10000 + b * 100 + c * 10;
}

// ------------------------------------------------------------
// 1. 元数据块工具
// ------------------------------------------------------------
const META_START = '// ==UserScript==';
const META_END = '// ==/UserScript==';

function extractMetaBlock(source) {
  const a = source.indexOf(META_START);
  const b = source.indexOf(META_END);
  if (a === -1 || b === -1 || b < a) throw new Error('找不到 ==UserScript== 元数据块');
  return source.slice(a, b + META_END.length);
}

/** 解析元数据块为 [{ key, value, line }] */
function parseMeta(block) {
  const out = [];
  for (const line of block.split(/\r?\n/)) {
    const m = /^\/\/\s+@(\w+)\s+(.*)$/.exec(line);
    if (m) out.push({ key: m[1], value: m[2].trim(), line });
  }
  return out;
}

// ------------------------------------------------------------
// 2. 注入 user.js 的 @version 与更新核心
// ------------------------------------------------------------
function injectUserjs(version) {
  let src = fs.readFileSync(P.userjs, 'utf8');
  const before = src;

  if (!/^\/\/\s+@version\s+/m.test(src)) throw new Error('user.js 缺少 @version 行');
  src = src.replace(/^(\/\/\s+@version\s+).*$/m, `$1${version}`);

  // 内联更新核心
  const coreSrc = fs.readFileSync(P.core, 'utf8').trimEnd();
  const a = src.indexOf(CORE_START);
  const b = src.indexOf(CORE_END);
  if (a === -1 || b === -1 || b < a) {
    throw new Error(`user.js 缺少内联标记 ${CORE_START} / ${CORE_END}`);
  }
  src = src.slice(0, a + CORE_START.length) + '\n' + coreSrc + '\n' + src.slice(b);

  if (src !== before) {
    if (!CHECK_ONLY) fs.writeFileSync(P.userjs, src, 'utf8');
    changed.push(USERJS_SOURCE_PATH);
  }
  return src;
}

// ------------------------------------------------------------
// 3. 根目录公开副本
// ------------------------------------------------------------
function writePublicUserjs(userjsSrc) {
  const exists = fs.existsSync(P.publicUserjs);
  const current = exists ? fs.readFileSync(P.publicUserjs, 'utf8') : null;
  if (current === userjsSrc) return;
  if (!CHECK_ONLY) fs.writeFileSync(P.publicUserjs, userjsSrc, 'utf8');
  changed.push(USERJS_PUBLIC_PATH);
}

// ------------------------------------------------------------
// 4. meta.js（只含元数据头）
// ------------------------------------------------------------
function writeMeta(userjsSrc) {
  const block = extractMetaBlock(userjsSrc);
  const exists = fs.existsSync(P.meta);
  const current = exists ? fs.readFileSync(P.meta, 'utf8') : null;
  if (current === block) return;
  if (!CHECK_ONLY) {
    fs.mkdirSync(path.dirname(P.meta), { recursive: true });
    fs.writeFileSync(P.meta, block, 'utf8');
  }
  changed.push(META_PATH);
}

// ------------------------------------------------------------
// 5. Android 注入资产（Engine.kt 直接拼这三份；user.js 为手机端独立源，只同步 shim/hookup）
// ------------------------------------------------------------
const SHIM_VERSION_TOKEN = '@DFH_VERSION@';

function injectGmShim(version) {
  if (!fs.existsSync(P.gmShim)) return;
  const src = fs.readFileSync(P.gmShim, 'utf8');
  // 首次注入替换占位符，之后按行覆盖，保证升版时不用手工改 shim
  const out = src.includes(SHIM_VERSION_TOKEN)
    ? src.split(SHIM_VERSION_TOKEN).join(version)
    : src.replace(/(var SCRIPT_VERSION = ')[^']*(';)/, `$1${version}$2`);
  if (out === src) return;
  if (!CHECK_ONLY) fs.writeFileSync(P.gmShim, out, 'utf8');
  changed.push('core/gm-shim.js');
}

function androidAssetSources(androidVersion, desktopVersion) {
  // 手机端 assets 的 gm-shim 副本必须带手机端自己的版本号（localVersion 读取它做更新比较）
  const shim = fs.readFileSync(P.gmShim, 'utf8')
    .replace(new RegExp(`SCRIPT_VERSION = '${(desktopVersion || '').replace(/\./g, '\\.')}'`), `SCRIPT_VERSION = '${androidVersion}'`);
  return {
    'gm-shim.js': shim,
    'hookup.js': fs.readFileSync(P.hookup, 'utf8'),
  };
}

function syncAndroidAssets(androidVersion, desktopVersion) {
  if (!fs.existsSync(P.androidAssets)) return;
  for (const [name, content] of Object.entries(androidAssetSources(androidVersion, desktopVersion))) {
    const file = path.join(P.androidAssets, name);
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (current === content) continue;
    if (!CHECK_ONLY) fs.writeFileSync(file, content, 'utf8');
    changed.push(`Android/app/src/main/assets/${name}`);
  }
}

// ------------------------------------------------------------
// 6. latest.json（冻结 schema）
// ------------------------------------------------------------
function changelogFor(version) {
  if (!fs.existsSync(P.readme)) return '';
  const lines = fs.readFileSync(P.readme, 'utf8').split(/\r?\n/);
  // 标题允许带平台后缀，如「### v5.4.24（手机端）」；后缀不参与版本匹配
  const start = lines.findIndex((l) => new RegExp(`^#{2,4}\\s*v${version.replace(/\./g, '\\.')}(?:\\s*[（(].*[）)])?\\s*$`).test(l.trim()));
  if (start === -1) return '';
  const out = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^#{2,4}\s/.test(line)) break;
    if (/^[-*]\s+/.test(line.trim())) out.push(line.trim());
  }
  return out.join('\n');
}

function windowsArtifact(version) {
  const distDir = path.join(ROOT, 'Windows', 'dist');
  if (!fs.existsSync(distDir)) return null;
  // 本地产物固定为「抖音续火助手.exe」（无版本号）；兼容旧命名
  const fixed = path.join(distDir, '抖音续火助手.exe');
  if (fs.existsSync(fixed)) return { name: '抖音续火助手.exe', file: fixed };
  const re = new RegExp(`-${version.replace(/\./g, '\\.')}-便携版-x64\\.exe$`);
  const name = fs.readdirSync(distDir).find((f) => re.test(f));
  return name ? { name, file: path.join(distDir, name) } : null;
}

// 本地产物固定「抖音续火助手.exe」（中文、无版本号）。
// GitHub Release 会强制改写非 ASCII 资产名（实测变 default.exe），
// 所以线上资产用与之对应的简短英文名，下载链接由 latest.json 提供。
const releaseAssetName = () => 'DouyinFireHelper.exe';
const androidReleaseAssetName = () => 'DouyinFireHelper.apk';

function androidArtifact() {
  const dir = path.join(ROOT, 'Android', 'app', 'build', 'outputs', 'apk', 'release');
  if (!fs.existsSync(dir)) return null;
  const name = fs.readdirSync(dir).find((f) => /\.apk$/i.test(f) && fs.statSync(path.join(dir, f)).isFile());
  return name ? { name, file: path.join(dir, name) } : null;
}

function sha256Of(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function releaseDownloadUrl(version, name) {
  return `https://github.com/${GITHUB.owner}/${GITHUB.repo}/releases/download/v${version}/${encodeURIComponent(name)}`;
}

function writeLatest(version, androidVersion) {
  // 保留已经算好的 sha256（发版时由发布脚本填入，重跑构建不会清空）
  let prev = null;
  try { prev = fs.existsSync(P.latest) ? JSON.parse(fs.readFileSync(P.latest, 'utf8')) : null; } catch (_) { prev = null; }
  const keepHash = (k) => (prev && prev[k] && typeof prev[k].sha256 === 'string' ? prev[k].sha256 : '');
  const artifact = RELEASE_URLS ? windowsArtifact(version) : null;
  if (RELEASE_URLS && !artifact) errors.push('Windows/dist 下没有当前版本的便携版 exe，无法生成直链与 sha256');
  const apk = RELEASE_URLS ? androidArtifact() : null;
  if (RELEASE_URLS && !apk) errors.push('Android release APK 未构建，无法生成直链与 sha256');
  const payload = {
    // 顶层 version = 桌面端/js 端版本；手机端以 android.version 为准
    version,
    changelog: changelogFor(androidVersion) || changelogFor(version) || `v${androidVersion}`,
    userscript: {
      meta: cdnRaw(META_PATH),
      install: cdnRaw(USERJS_PUBLIC_PATH),
    },
    android: apk
      ? { version: androidVersion, url: releaseDownloadUrl(androidVersion, androidReleaseAssetName()), sha256: sha256Of(apk.file) }
      : { version: androidVersion, url: githubReleasePage(), sha256: keepHash('android') },
    windows: artifact
      ? { version, url: releaseDownloadUrl(version, releaseAssetName()), sha256: sha256Of(artifact.file) }
      : { version, url: githubReleasePage(), sha256: keepHash('windows') },
  };
  const text = JSON.stringify(payload, null, 2) + '\n';
  const exists = fs.existsSync(P.latest);
  const current = exists ? fs.readFileSync(P.latest, 'utf8') : null;
  if (current === text) return payload;
  if (!CHECK_ONLY) {
    fs.mkdirSync(path.dirname(P.latest), { recursive: true });
    fs.writeFileSync(P.latest, text, 'utf8');
  }
  changed.push(LATEST_PATH);
  return payload;
}

// ------------------------------------------------------------
// 7. Android / 8. Windows
// ------------------------------------------------------------
function injectAndroid(version) {
  if (!fs.existsSync(P.gradle)) return;
  let src = fs.readFileSync(P.gradle, 'utf8');
  const before = src;
  const code = toVersionCode(version);
  src = src.replace(/(\bversionCode\s*=\s*)\d+/, `$1${code}`);
  src = src.replace(/(\bversionName\s*=\s*)"[^"]*"/, `$1"${version}"`);
  if (src !== before) {
    if (!CHECK_ONLY) fs.writeFileSync(P.gradle, src, 'utf8');
    changed.push('Android/app/build.gradle.kts');
  }
}

function injectWindows(version) {
  if (!fs.existsSync(P.pkg)) return;
  let pkg = fs.readFileSync(P.pkg, 'utf8');
  const beforePkg = pkg;
  pkg = pkg.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${version}"`);
  if (pkg !== beforePkg) {
    if (!CHECK_ONLY) fs.writeFileSync(P.pkg, pkg, 'utf8');
    changed.push('Windows/package.json');
  }

  if (!fs.existsSync(P.mainjs)) return;
  let main = fs.readFileSync(P.mainjs, 'utf8');
  const beforeMain = main;
  main = main.replace(/抖音续火助手 v\d+\.\d+\.\d+/g, `抖音续火助手 v${version}`);
  if (main !== beforeMain) {
    if (!CHECK_ONLY) fs.writeFileSync(P.mainjs, main, 'utf8');
    changed.push('Windows/main.js');
  }

  // 关于页的版本兜底文案（运行时会被 IPC 返回的真实版本覆盖）
  if (fs.existsSync(P.indexHtml)) {
    let html = fs.readFileSync(P.indexHtml, 'utf8');
    const beforeHtml = html;
    html = html.replace(/版本 \d+\.\d+\.\d+ · Windows 便携版/, `版本 ${version} · Windows 便携版`);
    if (html !== beforeHtml) {
      if (!CHECK_ONLY) fs.writeFileSync(P.indexHtml, html, 'utf8');
      changed.push('Windows/renderer/index.html');
    }
  }
}

// ------------------------------------------------------------
// 9. 一致性校验（无论是否 --check 都跑）
// ------------------------------------------------------------
function verify(version, androidVersion) {
  const userjs = fs.readFileSync(P.userjs, 'utf8');
  const meta = fs.readFileSync(P.meta, 'utf8');
  const latest = JSON.parse(fs.readFileSync(P.latest, 'utf8'));
  const publicSrc = fs.existsSync(P.publicUserjs) ? fs.readFileSync(P.publicUserjs, 'utf8') : null;

  const vUserjs = parseMeta(extractMetaBlock(userjs)).find((x) => x.key === 'version')?.value;
  const vMeta = parseMeta(meta).find((x) => x.key === 'version')?.value;

  if (vUserjs !== version) errors.push(`user.js @version=${vUserjs} ≠ VERSION=${version}`);
  if (vMeta !== version) errors.push(`meta.js @version=${vMeta} ≠ VERSION=${version}`);
  if (latest.version !== version) errors.push(`latest.json version=${latest.version} ≠ VERSION=${version}`);
  if (!latest.android || latest.android.version !== androidVersion) {
    errors.push(`latest.json android.version=${latest.android && latest.android.version} ≠ ANDROID_VERSION=${androidVersion}`);
  }
  const winUrl = latest.windows && latest.windows.url;
  if (typeof winUrl === 'string' && winUrl.includes('/releases/download/') && !/^[0-9a-f]{64}$/.test(latest.windows.sha256 || '')) {
    errors.push('latest.json windows 直链缺少合法 sha256');
  }
  const apkUrl = latest.android && latest.android.url;
  if (typeof apkUrl === 'string' && apkUrl.includes('/releases/download/') && !/^[0-9a-f]{64}$/.test(latest.android.sha256 || '')) {
    errors.push('latest.json android 直链缺少合法 sha256');
  }
  if (publicSrc === null) errors.push('根目录公开副本不存在');
  else if (publicSrc !== userjs) errors.push('根目录公开副本与 猴管/ 源文件不一致');

  if (fs.existsSync(P.gmShim)) {
    const shim = fs.readFileSync(P.gmShim, 'utf8');
    if (shim.includes(SHIM_VERSION_TOKEN)) errors.push('core/gm-shim.js 版本号占位符未注入');
    else if (!new RegExp(`SCRIPT_VERSION = '${version.replace(/\./g, '\\.')}'`).test(shim)) {
      errors.push(`core/gm-shim.js 版本号 ≠ VERSION=${version}`);
    }
  }

  if (fs.existsSync(P.androidAssets)) {
    for (const [name, content] of Object.entries(androidAssetSources(androidVersion, version))) {
      const file = path.join(P.androidAssets, name);
      if (!fs.existsSync(file)) { errors.push(`Android assets 缺少 ${name}`); continue; }
      if (fs.readFileSync(file, 'utf8') !== content) errors.push(`Android assets/${name} 与源不一致`);
    }
    // 手机端独立源只做存在性检查（行为由 git 与运行日志管理，不与桌面端比对）
    const mobileUserjs = path.join(P.androidAssets, 'user.js');
    if (!fs.existsSync(mobileUserjs) || fs.readFileSync(mobileUserjs, 'utf8').length < 1000) {
      errors.push('Android assets/user.js（手机端独立源）缺失或为空');
    }
  }

  if (fs.existsSync(P.gradle)) {
    const g = fs.readFileSync(P.gradle, 'utf8');
    const vn = /versionName\s*=\s*"([^"]*)"/.exec(g)?.[1];
    const vc = Number(/versionCode\s*=\s*(\d+)/.exec(g)?.[1]);
    if (vn !== androidVersion) errors.push(`Android versionName=${vn} ≠ ANDROID_VERSION=${androidVersion}`);
    if (vc !== toVersionCode(androidVersion)) errors.push(`Android versionCode=${vc} ≠ ${toVersionCode(androidVersion)}`);
  }
  if (fs.existsSync(P.pkg)) {
    const pj = JSON.parse(fs.readFileSync(P.pkg, 'utf8'));
    if (pj.version !== version) errors.push(`Windows package.json version=${pj.version} ≠ VERSION=${version}`);
  }
  if (fs.existsSync(P.mainjs)) {
    const m = fs.readFileSync(P.mainjs, 'utf8');
    const hits = m.match(/抖音续火助手 v\d+\.\d+\.\d+/g) || [];
    for (const h of hits) {
      if (h !== `抖音续火助手 v${version}`) errors.push(`Windows/main.js 标题版本残留: ${h}`);
    }
  }
}

// ------------------------------------------------------------
// main
// ------------------------------------------------------------
const version = readVersion();
const androidVersion = readAndroidVersion(version);
const userjsSrc = injectUserjs(version);
writePublicUserjs(userjsSrc);
writeMeta(userjsSrc);
injectGmShim(version);
syncAndroidAssets(androidVersion, version);
const latest = writeLatest(version, androidVersion);
injectAndroid(androidVersion);
injectWindows(version);
verify(version, androidVersion);

if (errors.length) {
  console.error('=== build-version 失败 ===');
  for (const e of errors) console.error('  ✗ ' + e);
  process.exit(1);
}

const tag = CHECK_ONLY ? 'check' : 'build';
console.log(`=== build-version (${tag}) OK ===`);
console.log(`  VERSION       ${version}`);
console.log(`  ANDROID       ${androidVersion}`);
console.log(`  versionCode   ${toVersionCode(androidVersion)}`);
console.log(`  仓库          ${GITHUB.owner}/${GITHUB.repo}@${GITHUB.branch}`);
console.log(`  产物          ${LATEST_PATH}, ${META_PATH}, ${USERJS_PUBLIC_PATH}`);
console.log(`  changelog     ${latest.changelog.split('\n').length} 条`);
console.log(`  变更文件      ${changed.length ? changed.join(', ') : '无（已是最新）'}`);
