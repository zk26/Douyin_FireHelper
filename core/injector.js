// ============================================================
// 注入器 (Node.js / Electron 用)
// 读取猴管目录下的油猴脚本，剥离 // ==UserScript== 元数据块，
// 拼装「GM-shim + user.js 主体 + hookup」成一段可直接注入页面的脚本。
// ============================================================
'use strict';

const fs = require('fs');
const path = require('path');

// 默认定位到仓库根的 猴管/DouyinFireHelper.user.js 与 core/*.js
const ROOT = path.resolve(__dirname, '..');
const USERJS_PATH = path.join(ROOT, '猴管', 'DouyinFireHelper.user.js');
const GM_SHIM_PATH = path.join(__dirname, 'gm-shim.js');
const HOOKUP_PATH = path.join(__dirname, 'hookup.js');

function stripMetadata(source) {
  const end = source.indexOf('// ==/UserScript==');
  if (end === -1) return source; // 没有元数据块，原样返回
  return source.slice(end + '// ==/UserScript=='.length);
}

function loadOrThrow(file) {
  if (!fs.existsSync(file)) {
    throw new Error(`核心文件不存在: ${file}`);
  }
  return fs.readFileSync(file, 'utf8');
}

/**
 * 组装完整注入脚本。
 * @param {object} [opts]
 * @param {string} [opts.userjsPath]  油猴脚本路径（默认 猴管/DouyinFireHelper.user.js）
 * @param {string} [opts.gmShimPath]  GM shim 路径
 * @param {string} [opts.hookupPath]  hookup 路径
 * @returns {{ script: string, parts: {gmShim:string, userjs:string, hookup:string} }}
 */
function buildInjectionScript(opts = {}) {
  const userjsPath = opts.userjsPath || USERJS_PATH;
  const gmShimPath = opts.gmShimPath || GM_SHIM_PATH;
  const hookupPath = opts.hookupPath || HOOKUP_PATH;

  const gmShim = loadOrThrow(gmShimPath);
  const userjs = stripMetadata(loadOrThrow(userjsPath));
  const hookup = loadOrThrow(hookupPath);

  const script = [
    '(function(){',
    '/* ---- GM API 适配层 ---- */',
    gmShim,
    '/* ---- user.js 主体 ---- */',
    userjs,
    '/* ---- 宿主桥 hookup ---- */',
    hookup,
    '})();'
  ].join('\n');

  return { script, parts: { gmShim, userjs, hookup } };
}

module.exports = { buildInjectionScript, stripMetadata, USERJS_PATH };
