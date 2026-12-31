'use strict';
// ============================================================
// Windows 端更新检查适配层
//
// 算法不在这里：唯一实现在 core/update-check.js（与油猴端内联的是同一份文件）。
// 本模块只负责「Node 内置 fetch 适配 + 结果推送」，零新增依赖。
//
// 安全约束（见 AI_CONTEXT.md）：
//  - 只发 GET 读公开 JSON，不 POST 任何本地数据到更新源；
//  - 绝不写、替换、覆盖便携版自身文件；
//  - 任何失败都静默返回，不弹窗、不阻塞主流程。
// ============================================================

const http = require('http');

/**
 * fetch 适配器：与 core 约定的 (url, timeoutMs, cb) => { abort } 签名一致。
 */
function fetchRequest(url, timeoutMs, cb) {
  const controller = new AbortController();
  let settled = false;
  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    try { controller.abort(); } catch (_) { /* 忽略 */ }
    cb({ ok: false, reason: 'timeout' });
  }, timeoutMs);

  const finish = (payload) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    cb(payload);
  };

  Promise.resolve()
    .then(() => fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'Cache-Control': 'no-cache' },
    }))
    .then(async (res) => {
      if (!res || res.status !== 200) return finish({ ok: false, reason: 'status:' + (res && res.status) });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch (_) { return finish({ ok: false, reason: 'parse' }); }
      finish({ ok: true, json });
    })
    .catch((err) => finish({ ok: false, reason: err && err.name === 'AbortError' ? 'timeout' : 'error' }));

  return {
    abort() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { controller.abort(); } catch (_) { /* 忽略 */ }
    },
  };
}

/**
 * 执行一次多源竞速。
 * @param {object} opts
 * @param {object} opts.core          core/update-check.js 的导出对象
 * @param {string} opts.localVersion  本地版本，通常 app.getVersion()
 * @returns {Promise<object>} 永不 reject
 */
async function checkForUpdate(opts) {
  const { core, localVersion } = opts || {};
  if (!core || typeof core.raceLatest !== 'function') return { ok: false, reason: 'no-core' };
  // 桌面端版本提取：用 windows.version 比对（顶层 version 是 JS 油猴端版本，
  // 桌面发新版不抬顶层时靠顶层字段比对会永远「已是最新」）；无 windows 段时回退顶层
  const pickWin = (json) => (json && json.windows && json.windows.version) || (json && json.version) || '';
  try {
    const r = await core.raceLatest({
      feeds: core.FEEDS,
      request: fetchRequest,
      timeoutMs: core.TIMEOUT_MS,
      floor: localVersion,
      pickVersion: pickWin,
    });
    if (!r || !r.ok) return { ok: false, reason: 'offline', elapsed: r && r.elapsed };
    const remote = pickWin(r.latest);
    return {
      ok: true,
      local: localVersion,
      remote,
      latest: r.latest,
      source: r.source,
      elapsed: r.elapsed,
      isNewer: core.isNewer(remote, localVersion),
    };
  } catch (err) {
    return { ok: false, reason: 'exception' };
  }
}

/**
 * 按 CallbackService 的事件格式把结果推给 localhost 后端：
 *   POST http://localhost:<port>/done   body = { ...payload, ts }
 * 失败静默，永不 reject。
 */
function notifyBackend(payload, port, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; resolve(v); };
    try {
      const body = JSON.stringify({ ...payload, ts: Date.now() });
      const req = http.request({
        host: 'localhost',
        port: Number(port) || 7788,
        path: '/done',
        method: 'POST',
        timeout: timeoutMs || 2000,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      }, (res) => { res.resume(); finish({ ok: res.statusCode >= 200 && res.statusCode < 300 }); });
      req.on('timeout', () => { try { req.destroy(); } catch (_) { /* 忽略 */ } finish({ ok: false }); });
      req.on('error', () => finish({ ok: false }));
      req.write(body);
      req.end();
    } catch (_) {
      finish({ ok: false });
    }
  });
}

module.exports = { fetchRequest, checkForUpdate, notifyBackend };
