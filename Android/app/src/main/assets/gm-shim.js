// ============================================================
// GM API 适配层 (gm-shim)
// 在非油猴环境 (Electron / Android WebView) 中伪造 Tampermonkey 的
// GM_* API，使 DouyinFireHelper.user.js 的 IIFE 主体可以原样运行。
// 存储落到页面 localStorage（按 douyin.com origin 隔离，随宿主持久化），
// 并通过 window.__dfhHost.emit('store', ...) 镜像给宿主用于原生 UI。
// ============================================================
(function () {
  'use strict';

  // localStorage 键前缀，避免与页面自身存储冲突
  var NS = '__dfh_gm__:';

  var bridge = (window.__dfhHost && typeof window.__dfhHost.emit === 'function') ? window.__dfhHost : null;

  function lsKey(k) { return NS + k; }
  // 桥契约：emit(eventName, jsonString) —— Electron contextBridge 与 Android
  // addJavascriptInterface 均以字符串为稳定通道。
  function emit(ev, data) {
    if (bridge) { try { bridge.emit(ev, JSON.stringify(data)); } catch (e) { /* 桥不可用时静默 */ } }
  }

  function GM_setValue(k, v) {
    var s;
    try { s = JSON.stringify(v); } catch (e) { s = String(v); }
    try { localStorage.setItem(lsKey(k), s); } catch (e) { /* 隐私模式/配额 */ }
    emit('store', { key: k, value: v });
  }

  function GM_getValue(k, fb) {
    var s = null;
    try { s = localStorage.getItem(lsKey(k)); } catch (e) { /* ignore */ }
    if (s === null || s === undefined) return fb;
    try { return JSON.parse(s); } catch (e) { return s; }
  }

  function GM_deleteValue(k) {
    try { localStorage.removeItem(lsKey(k)); } catch (e) { /* ignore */ }
    emit('store', { key: k, value: undefined, deleted: true });
  }

  function GM_listValues() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (key && key.indexOf(NS) === 0) out.push(key.slice(NS.length));
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  // 脚本仅用 GM_xmlhttpRequest 做 localhost 后端回调与更新源读取，fetch 即可满足
  // 更新源只放行 https + GET，且不带任何凭据（与油猴端 @connect 范围一致）
  var UPDATE_HOSTS = ['gcore.jsdelivr.net', 'testingcf.jsdelivr.net', 'cdn.jsdmirror.com', 'gitee.com', 'raw.giteeusercontent.com'];

  function allowedUrl(url, method) {
    try {
      var u = new URL(String(url), location.href);
      var local = u.protocol === 'http:' &&
        (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]');
      if (local) return true;
      return u.protocol === 'https:' &&
        String(method || 'GET').toUpperCase() === 'GET' &&
        UPDATE_HOSTS.indexOf(u.hostname) !== -1;
    } catch (e) { return false; }
  }

  function GM_xmlhttpRequest(details) {
    if (!allowedUrl(details.url, details.method)) {
      if (details.onerror) details.onerror(new Error('URL 不允许'));
      return { abort: function () {} };
    }
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var opts = {
      method: details.method || 'GET',
      headers: details.headers || {},
      credentials: 'omit',
      cache: 'no-store'
    };
    if (controller) opts.signal = controller.signal;
    if (details.data !== null && details.data !== undefined) opts.body = details.data;

    var settled = false;
    var timer = null;
    function settle(fn, arg) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (typeof fn === 'function') fn(arg);
    }

    if (details.timeout) {
      timer = setTimeout(function () {
        if (controller) { try { controller.abort(); } catch (e) { /* 忽略 */ } }
        settle(details.ontimeout, new Error('请求超时'));
      }, details.timeout);
    }

    fetch(details.url, opts)
      .then(function (res) {
        var r = {
          status: res.status,
          statusText: res.statusText,
          responseHeaders: res.headers,
          finalUrl: res.url
        };
        var rt = details.responseType || 'text';
        if (rt === 'json') return res.json().then(function (j) { r.response = j; return r; });
        if (rt === 'blob') return res.blob().then(function (b) { r.response = b; return r; });
        return res.text().then(function (t) { r.responseText = t; r.response = t; return r; });
      })
      .then(function (r) { settle(details.onload, r); })
      .catch(function (e) { settle(details.onerror, e); });

    return {
      abort: function () {
        if (controller) { try { controller.abort(); } catch (e) { /* 忽略 */ } }
        settle(details.onabort, new Error('已中止'));
      }
    };
  }

  function GM_notification(a, b) {
    var payload;
    if (typeof a === 'object' && a !== null) payload = a;
    else payload = { title: b || '续火助手', text: a, timeout: 3000 };
    emit('notification', payload);
  }

  function GM_registerMenuCommand() { /* 原生宿主无菜单命令，空实现 */ }

  // 版本号由 scripts/build-version.mjs 注入；未注入时不暴露 GM_info，
  // 脚本会退回「暂时无法检查」，不会拿占位符当版本号
  var SCRIPT_VERSION = '5.3.10';
  if (/^\d+\.\d+\.\d+$/.test(SCRIPT_VERSION)) {
    window.GM_info = { script: { version: SCRIPT_VERSION } };
  }

  // 脚本以裸标识符调用 GM_*，挂到 window 上即可被引用
  window.GM_setValue = GM_setValue;
  window.GM_getValue = GM_getValue;
  window.GM_deleteValue = GM_deleteValue;
  window.GM_listValues = GM_listValues;
  window.GM_xmlhttpRequest = GM_xmlhttpRequest;
  window.GM_notification = GM_notification;
  window.GM_registerMenuCommand = GM_registerMenuCommand;
})();
