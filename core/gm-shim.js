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

  // 脚本仅用 GM_xmlhttpRequest 做 localhost 后端回调，fetch 即可满足
  function allowedUrl(url) {
    try {
      var u = new URL(String(url), location.href);
      return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]');
    } catch (e) { return false; }
  }

  function GM_xmlhttpRequest(details) {
    if (!allowedUrl(details.url)) {
      if (details.onerror) details.onerror(new Error('URL 不允许'));
      return;
    }
    var opts = {
      method: details.method || 'GET',
      headers: details.headers || {},
      credentials: 'omit'
    };
    if (details.data !== null && details.data !== undefined) opts.body = details.data;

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
      .then(function (r) { if (details.onload) details.onload(r); })
      .catch(function (e) { if (details.onerror) details.onerror(e); });
  }

  function GM_notification(a, b) {
    var payload;
    if (typeof a === 'object' && a !== null) payload = a;
    else payload = { title: b || '续火助手', text: a, timeout: 3000 };
    emit('notification', payload);
  }

  function GM_registerMenuCommand() { /* 原生宿主无菜单命令，空实现 */ }

  // 脚本以裸标识符调用 GM_*，挂到 window 上即可被引用
  window.GM_setValue = GM_setValue;
  window.GM_getValue = GM_getValue;
  window.GM_deleteValue = GM_deleteValue;
  window.GM_listValues = GM_listValues;
  window.GM_xmlhttpRequest = GM_xmlhttpRequest;
  window.GM_notification = GM_notification;
  window.GM_registerMenuCommand = GM_registerMenuCommand;
})();
