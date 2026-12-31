// ============================================================
// 更新检查核心（唯一算法实现）
// 双模式：Node require 取到 module.exports；浏览器取到全局 DFHUpdateCore。
// 本文件会被 scripts/build-version.mjs 原样内联进 猴管/DouyinFireHelper.user.js，
// 因此必须零依赖、零顶层副作用、不能用 import/export。
//
// 契约：
//  - 四个源并行竞速：单源超时 2500ms，保底源 Gitee 放宽到 8000ms，
//    等保底源返回后再定论，取版本最高者（比本地新则立即胜出），其余 abort；
//  - 全失败返回 { ok:false }，不抛异常、不弹窗；
//  - 版本比较是 SemVer 数值比较，忽略 v 前缀。
// ============================================================
(function (root, factory) {
  'use strict';
  var api = factory();
  // 双通道：Node 走 require，浏览器/沙箱走全局；两边都挂，避免宿主同时提供 module 时丢引用
  if (root) root.DFHUpdateCore = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** 单源超时（毫秒），冻结值 */
  var TIMEOUT_MS = 2500;

  /** 保底源（Gitee 国内镜像）超时：更宽松，其余源全失败时仍能兜底 */
  var BACKUP_TIMEOUT_MS = 8000;

  /** 更新源数组：顺序即优先级展示顺序，但请求是并行的；带 backup 的源为保底源 */
  var FEEDS = [
    {
      name: 'gitee',
      url: 'https://gitee.com/ikee002/Douyin_FireHelper/raw/main/update/latest.json',
      timeoutMs: BACKUP_TIMEOUT_MS,
      backup: true
    },
    {
      name: 'jsdelivr-gcore',
      url: 'https://gcore.jsdelivr.net/gh/zk26/Douyin_FireHelper@main/update/latest.json'
    },
    {
      name: 'jsdelivr-testingcf',
      url: 'https://testingcf.jsdelivr.net/gh/zk26/Douyin_FireHelper@main/update/latest.json'
    },
    {
      name: 'jsdmirror',
      url: 'https://cdn.jsdmirror.com/gh/zk26/Douyin_FireHelper@main/update/latest.json'
    }
  ];

  /** 解析 SemVer（忽略 v 前缀与 -prerelease / +build 后缀），失败返回 null */
  function parseSemver(input) {
    if (typeof input !== 'string') return null;
    var s = input.trim().replace(/^[vV]/, '');
    var core = s.split(/[-+]/, 1)[0];
    var m = /^(\d+)\.(\d+)\.(\d+)$/.exec(core);
    if (!m) return null;
    return { major: +m[1], minor: +m[2], patch: +m[3] };
  }

  /** SemVer 数值比较：a>b 返回 1，a<b 返回 -1，相等返回 0；非法版本返回 null */
  function compareSemver(a, b) {
    var x = parseSemver(a), y = parseSemver(b);
    if (!x || !y) return null;
    if (x.major !== y.major) return x.major > y.major ? 1 : -1;
    if (x.minor !== y.minor) return x.minor > y.minor ? 1 : -1;
    if (x.patch !== y.patch) return x.patch > y.patch ? 1 : -1;
    return 0;
  }

  /** 远端清单是否可信：version 合法 + 至少给出一个可用的安装地址 */
  function isValidLatest(obj) {
    if (!obj || typeof obj !== 'object') return false;
    if (!parseSemver(obj.version)) return false;
    var us = obj.userscript;
    if (!us || typeof us !== 'object') return false;
    var install = us.install;
    if (typeof install !== 'string' || !/^https?:\/\//.test(install)) return false;
    return true;
  }

  /**
   * 多源并行竞速，取版本最高者。
   *
   * 传入 opts.floor（本地版本）时，只要有源返回比 floor 更新的版本就立即胜出，
   * 不必等其余源；否则等到全部返回或超时再取最高版本——否则 CDN 的旧缓存会先到，
   * 把「其实有新版」误判成「已是最新」。
   *
   * @param {object} opts
   * @param {Array}  opts.feeds      源列表（默认 FEEDS）
   * @param {Function} opts.request  (url, timeoutMs, cb) => { abort() }；cb 只应被调用一次，
   *                                 参数为 { ok:boolean, json?:object }
   * @param {number} [opts.timeoutMs]
   * @param {string} [opts.floor]    本地版本；用于提前胜出判断
   * @param {number} [opts.now]
   * @returns {Promise<{ok:boolean, latest?:object, source?:string, url?:string,
   *                    at?:number, elapsed:number, errors?:Array}>}
   */
  function raceLatest(opts) {
    var options = opts || {};
    var feeds = options.feeds || FEEDS;
    var request = options.request;
    var timeoutMs = options.timeoutMs || TIMEOUT_MS;
    var clock = options.now || function () { return Date.now(); };
    var floor = options.floor || null;
    // 端内版本提取器：默认取顶层 version（JS 端）；桌面端传入取 windows.version
    var pick = typeof options.pickVersion === 'function'
      ? options.pickVersion
      : function (json) { return json && json.version; };
    var startedAt = clock();

    return new Promise(function (resolve) {
      var settled = false;
      var pending = 0;
      var errors = [];
      var aborters = [];
      var best = null;
      var timer = null;

      function finish(payload) {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        // 胜出即终止其余请求，避免幽灵回调
        for (var i = 0; i < aborters.length; i++) {
          try { aborters[i](); } catch (_) { /* 忽略 abort 异常 */ }
        }
        payload.elapsed = clock() - startedAt;
        resolve(payload);
      }

      function win() {
        finish({ ok: true, latest: best.json, source: best.feed.name, url: best.feed.url, at: clock() });
      }

      if (typeof request !== 'function' || !feeds.length) {
        finish({ ok: false, errors: [], elapsed: 0 });
        return;
      }

      // 全局兜底超时取各源最大值（保底源 Gitee 更宽松），
      // 保底源未返回前不提前收尾，避免 CDN 旧缓存把「有新版」误判成「已是最新」
      var maxTimeout = timeoutMs;
      feeds.forEach(function (f) {
        if (f && f.timeoutMs && f.timeoutMs > maxTimeout) maxTimeout = f.timeoutMs;
      });

      // 关键：所有请求在同一个同步块内全部发起，绝不串行等待
      feeds.forEach(function (feed) {
        pending++;
        var handled = false;
        function done(res) {
          if (handled) return;
          handled = true;
          if (settled) return;
          if (res && res.ok && isValidLatest(res.json)) {
            if (!best || compareSemver(pick(res.json), pick(best.json)) > 0) {
              best = { json: res.json, feed: feed };
            }
            // 已经比本地新：不必等其余源
            if (floor && compareSemver(pick(best.json), floor) > 0) { win(); return; }
          } else {
            errors.push({ source: feed.name, reason: res && res.reason ? res.reason : 'invalid' });
          }
          pending--;
          if (pending > 0) return;
          if (best) win(); else finish({ ok: false, errors: errors });
        }
        var handle;
        try {
          handle = request(feed.url, feed.timeoutMs || timeoutMs, done);
        } catch (err) {
          done({ ok: false, reason: 'throw' });
          return;
        }
        if (handle && typeof handle.abort === 'function') aborters.push(handle.abort);
      });

      // 超时兜底：取目前已到的最高版本，全失败则静默降级
      timer = setTimeout(function () {
        if (best) win(); else finish({ ok: false, errors: errors });
      }, maxTimeout);
    });
  }

  /**
   * 判断是否该做当天的自动检查（不同步触发定时器，只比日期字符串）。
   * @param {string} lastDate 上次自动检查的日期，形如 2026-12-07
   * @param {string} today    今天日期
   */
  function shouldCheckToday(lastDate, today) {
    if (!today) return false;
    if (!lastDate) return true;
    return lastDate !== today;
  }

  /** 远端版本是否比本地新（本地非法时不下结论） */
  function isNewer(remote, local) {
    var cmp = compareSemver(remote, local);
    return cmp === null ? false : cmp > 0;
  }

  return {
    TIMEOUT_MS: TIMEOUT_MS,
    FEEDS: FEEDS,
    parseSemver: parseSemver,
    compareSemver: compareSemver,
    isValidLatest: isValidLatest,
    raceLatest: raceLatest,
    shouldCheckToday: shouldCheckToday,
    isNewer: isNewer
  };
});
