#!/usr/bin/env node
// ============================================================
// 版本注入 + 发布产物生成
//
//   node scripts/build-version.mjs          # 注入并校验
//   node scripts/build-version.mjs --check  # 只校验，不写文件
//
// 唯一真源：根目录 VERSION。本脚本负责把它注入到四处，并生成两份发布产物：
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
// 零依赖：只用 Node 内置模块。
// ============================================================

import fs from 'node:fs';
import path from 'node:path';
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

const P = {
  version: path.join(ROOT, VERSION_PATH),
  userjs: path.join(ROOT, USERJS_SOURCE_PATH),
  publicUserjs: path.join(ROOT, USERJS_PUBLIC_PATH),
  meta: path.join(ROOT, META_PATH),
  latest: path.join(ROOT, LATEST_PATH),
  core: path.join(ROOT, 'core', 'update-check.js'),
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

/** versionCode 规则：major*10000 + minor*100 + patch */
function toVersionCode(v) {
  const [a, b, c] = v.split('.').map(Number);
  return a * 10000 + b * 100 + c;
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
// 5. latest.json（冻结 schema）
// ------------------------------------------------------------
function changelogFor(version) {
  if (!fs.existsSync(P.readme)) return '';
  const lines = fs.readFileSync(P.readme, 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => new RegExp(`^#{2,4}\\s*v${version.replace(/\./g, '\\.')}\\s*$`).test(l.trim()));
  if (start === -1) return '';
  const out = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^#{2,4}\s/.test(line)) break;
    if (/^[-*]\s+/.test(line.trim())) out.push(line.trim());
  }
  return out.join('\n');
}

function writeLatest(version) {
  // 保留已经算好的 sha256（发版时由发布脚本填入，重跑构建不会清空）
  let prev = null;
  try { prev = fs.existsSync(P.latest) ? JSON.parse(fs.readFileSync(P.latest, 'utf8')) : null; } catch (_) { prev = null; }
  const keepHash = (k) => (prev && prev[k] && typeof prev[k].sha256 === 'string' ? prev[k].sha256 : '');
  const payload = {
    version,
    changelog: changelogFor(version) || `v${version}`,
    userscript: {
      meta: cdnRaw(META_PATH),
      install: cdnRaw(USERJS_PUBLIC_PATH),
    },
    android: { url: githubReleasePage(), sha256: keepHash('android') },
    windows: { url: githubReleasePage(), sha256: keepHash('windows') },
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
// 6. Android / 7. Windows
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
// 8. 一致性校验（无论是否 --check 都跑）
// ------------------------------------------------------------
function verify(version) {
  const userjs = fs.readFileSync(P.userjs, 'utf8');
  const meta = fs.readFileSync(P.meta, 'utf8');
  const latest = JSON.parse(fs.readFileSync(P.latest, 'utf8'));
  const publicSrc = fs.existsSync(P.publicUserjs) ? fs.readFileSync(P.publicUserjs, 'utf8') : null;

  const vUserjs = parseMeta(extractMetaBlock(userjs)).find((x) => x.key === 'version')?.value;
  const vMeta = parseMeta(meta).find((x) => x.key === 'version')?.value;

  if (vUserjs !== version) errors.push(`user.js @version=${vUserjs} ≠ VERSION=${version}`);
  if (vMeta !== version) errors.push(`meta.js @version=${vMeta} ≠ VERSION=${version}`);
  if (latest.version !== version) errors.push(`latest.json version=${latest.version} ≠ VERSION=${version}`);
  if (publicSrc === null) errors.push('根目录公开副本不存在');
  else if (publicSrc !== userjs) errors.push('根目录公开副本与 猴管/ 源文件不一致');

  if (fs.existsSync(P.gradle)) {
    const g = fs.readFileSync(P.gradle, 'utf8');
    const vn = /versionName\s*=\s*"([^"]*)"/.exec(g)?.[1];
    const vc = Number(/versionCode\s*=\s*(\d+)/.exec(g)?.[1]);
    if (vn !== version) errors.push(`Android versionName=${vn} ≠ VERSION=${version}`);
    if (vc !== toVersionCode(version)) errors.push(`Android versionCode=${vc} ≠ ${toVersionCode(version)}`);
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
const userjsSrc = injectUserjs(version);
writePublicUserjs(userjsSrc);
writeMeta(userjsSrc);
const latest = writeLatest(version);
injectAndroid(version);
injectWindows(version);
verify(version);

if (errors.length) {
  console.error('=== build-version 失败 ===');
  for (const e of errors) console.error('  ✗ ' + e);
  process.exit(1);
}

const tag = CHECK_ONLY ? 'check' : 'build';
console.log(`=== build-version (${tag}) OK ===`);
console.log(`  VERSION       ${version}`);
console.log(`  versionCode   ${toVersionCode(version)}`);
console.log(`  仓库          ${GITHUB.owner}/${GITHUB.repo}@${GITHUB.branch}`);
console.log(`  产物          ${LATEST_PATH}, ${META_PATH}, ${USERJS_PUBLIC_PATH}`);
console.log(`  changelog     ${latest.changelog.split('\n').length} 条`);
console.log(`  变更文件      ${changed.length ? changed.join(', ') : '无（已是最新）'}`);
