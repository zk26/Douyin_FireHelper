// ============================================================
// 宿主桥 hookup
// 在 user.js IIFE 执行之后运行：等待 window.__DFH_APP 就绪，
// 把日志/状态/进度/完成事件转发给宿主原生 UI (window.__dfhHost.emit)，
// 并暴露 window.__dfhCommand(cmd, args) 供宿主下发指令。
// ============================================================
(function () {
  'use strict';

  function emit(ev, data) {
    if (window.__dfhHost && typeof window.__dfhHost.emit === 'function') {
      try { window.__dfhHost.emit(ev, JSON.stringify(data)); } catch (e) { /* ignore */ }
    }
  }

  function snapshot() {
    var app = window.__DFH_APP;
    if (!app) return null;
    try {
      return {
        state: app.fsm ? app.fsm.state : null,
        paused: !!app.paused,
        autoSendEnabled: !!app.autoSendEnabled,
        sentCount: app.stats ? app.stats.count : 0,
        totalUsers: app.parsedUsers ? app.parsedUsers.length : 0,
        failedList: app.retry ? app.retry.failedList : [],
        nextTime: app.scheduler && app.scheduler.nextTime ? app.scheduler.nextTime.toISOString() : null,
        config: app.config ? app.config.data : null,
        fireDays: app.getMaxFireDays ? app.getMaxFireDays() : (app.config && app.config.data ? app.config.data.fireDays : null)
      };
    } catch (e) { return null; }
  }

  function currentTargets() {
    var app = window.__DFH_APP;
    var raw = (app && app.config && app.config.data && app.config.data.targetUsernames) || '';
    return String(raw).split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
  }

  // 与网页版面板一致：等待会话列表加载，扫描 DOM，并合并接口拦截到的用户。
  function getUserList() {
    var app = window.__DFH_APP;
    var ITEM_SEL = '[class*="item-header-name-"], .conversationConversationItemtitle';
    var NO_MORE = '[class*="no-more-tip-"]';
    var seen = new Set();
    var users = [];
    var avatars = {};

    function add(name) {
      name = String(name || '').trim();
      if (name && !seen.has(name)) { seen.add(name); users.push(name); }
    }
    // 名字元素向上找几层就是会话条目；头像只认「class 明确含 avatar/portrait/photo」的容器，
    // 抓不到就留空，由 UI 用默认头像兜底（群聊拼贴头像也走默认）
    function avatarOf(nameEl) {
      var p = nameEl;
      for (var i = 0; i < 5 && p && p !== document.body; i++) {
        p = p.parentElement;
        if (!p) break;
        // 优先找明确的头像容器；跳过包着名字的容器（如 item-header-name）
        var boxes = p.querySelectorAll('[class*="avatar"], [class*="portrait"], [class*="photo"]');
        for (var b = 0; b < boxes.length; b++) {
          var box = boxes[b];
          if (box.contains(nameEl)) continue;
          var imgs = box.tagName === 'IMG' ? [box] : Array.prototype.slice.call(box.querySelectorAll('img'));
          var bigImgs = [];
          for (var k = 0; k < imgs.length; k++) {
            var im = imgs[k];
            var rw = 0;
            try { rw = im.getBoundingClientRect().width || 0; } catch (e) { rw = 0; }
            var w = Math.max(rw, im.naturalWidth || 0, im.width || 0);
            var cls = String((im.className && im.className.baseVal !== undefined) ? im.className.baseVal : (im.className || ''));
            if (/emoji|icon|badge|level|flame|spark|fire|honor/i.test(cls + ' ' + String(im.src || ''))) continue;
            if (w >= 20) bigImgs.push(im);
          }
          // 群聊拼贴头像：同一容器里塞了 ≥2 张相近尺寸的成员头像 → 群聊不取头像，走默认
          if (bigImgs.length >= 2) return '';
          if (bigImgs.length === 1) {
            var src = String(bigImgs[0].currentSrc || bigImgs[0].src || bigImgs[0].getAttribute('data-src') || '');
            if (/^https?:/i.test(src)) return src;
          }
          // 头像用背景图实现时直接取背景图
          var bg = '';
          try { bg = window.getComputedStyle(box).backgroundImage || ''; } catch (e) { bg = ''; }
          var m = bg.match(/url\(["']?(.*?)["']?\)/);
          if (m && m[1] && /^https?:/i.test(m[1])) return m[1];
        }
        // 该层没有明确的头像容器才退回通用评分
        var found = bestAvatarIn(p);
        if (found) return found;
      }
      return '';
    }
    function bestAvatarIn(root) {
      var best = '';
      var bestScore = 0;
      var imgs = root.querySelectorAll('img');
      for (var i = 0; i < imgs.length; i++) {
        var img = imgs[i];
        var src = String(img.currentSrc || img.src || img.getAttribute('data-src') || img.getAttribute('src') || '');
        if (!/^https?:/i.test(src)) continue;
        var cls = String((img.className && img.className.baseVal !== undefined) ? img.className.baseVal : (img.className || ''));
        var rw = 0;
        try { rw = img.getBoundingClientRect().width || 0; } catch (e) { rw = 0; }
        var w = Math.max(rw, img.naturalWidth || 0, img.width || 0);
        // 小图标（火花、等级、勋章）普遍 < 24px，直接排除；未加载时 w=0 靠 class 判断
        if (w > 0 && w < 24) continue;
        if (/emoji|icon|badge|level|flame|spark|fire|honor/i.test(cls) || /emoji|icon|badge|level|flame|spark|fire|honor/i.test(src)) continue;
        var isAvatarCls = /avatar|head|photo|portrait/i.test(cls) || /avatar|head|photo|portrait/i.test(src);
        // 只有明确带头像标记的 img 才参与评分，避免把聊天图片/贴纸误当头像
        if (!isAvatarCls) continue;
        var score = (w >= 32 ? 10 : (w > 0 ? 3 : 6)) + Math.min(w, 96) / 96;
        if (score > bestScore) { bestScore = score; best = src; }
      }
      if (best) return best;
      // 兜底：头像用背景图实现时，从 class 含 avatar/head 的元素 background-image 里取
      var divs = root.querySelectorAll('div[class*="avatar"], div[class*="head"], span[class*="avatar"]');
      for (var j = 0; j < divs.length; j++) {
        var bg = '';
        try { bg = window.getComputedStyle(divs[j]).backgroundImage || ''; } catch (e) { bg = ''; }
        var m = bg.match(/url\(["']?(.*?)["']?\)/);
        if (m && m[1] && /^https?:/i.test(m[1])) return m[1];
      }
      return '';
    }
    function scanVisible() {
      document.querySelectorAll(ITEM_SEL).forEach(function (el) {
        var name = String(el.textContent || '').trim();
        add(name);
        // 只在还没有有效头像时写入，避免后扫到的空值覆盖已抓到的真实头像
        var got = name ? avatarOf(el) : '';
        if (got && !avatars[name]) avatars[name] = got;
      });
    }
    function apiUsers() {
      return app && app.chatUsers ? app.chatUsers.slice() : [];
    }
    function findContainer() {
      var sample = document.querySelector(ITEM_SEL);
      if (!sample) return null;
      var el = sample.parentElement;
      while (el && el !== document.body) {
        var s = window.getComputedStyle(el);
        if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 10) return el;
        el = el.parentElement;
      }
      return null;
    }

    return new Promise(function (resolve) {
      function finish(source) {
        var domCount = users.length;
        var api = apiUsers();
        // 优先保持会话列表 DOM 顺序，只在没有 DOM 名单时才用接口名单
        if (!users.length) api.forEach(add);
        var targets = currentTargets();
        targets.forEach(add);
        resolve({
          users: users,
          avatars: avatars,
          targets: targets,
          source: source,
          domCount: domCount,
          apiCount: api.length
        });
      }

      function startScan() {
        scanVisible();
        var container = findContainer();
        if (!container) { finish(users.length ? 'dom' : 'api'); return; }

        var origScrollTop = container.scrollTop;
        var lastScrollTop = -1;
        var stuck = 0;
        var steps = 0;
        var timer = setInterval(function () {
          steps++;
          if (!document.body.contains(container)) { clearInterval(timer); finish('api'); return; }
          if (document.querySelector(NO_MORE)) {
            clearInterval(timer); container.scrollTop = origScrollTop; finish('dom'); return;
          }
          scanVisible();
          container.scrollTop += 600;
          if (container.scrollTop === lastScrollTop) stuck++; else { stuck = 0; lastScrollTop = container.scrollTop; }
          if (stuck >= 3 || steps >= 40) {
            clearInterval(timer); container.scrollTop = origScrollTop; finish('dom'); return;
          }
        }, 250);
      }

      scanVisible();
      if (users.length || apiUsers().length) { startScan(); return; }

      // 会话列表可能比页面加载慢，最多等待 4 秒再判定为空
      var waited = 0;
      var waitTimer = setInterval(function () {
        waited += 400;
        if (document.querySelector(ITEM_SEL) || apiUsers().length || waited >= 4000) {
          clearInterval(waitTimer);
          startScan();
        }
      }, 400);
    });
  }

  // 宿主通过 evaluateJavascript 调用，返回 JSON（Electron/WebView 均可序列化）
  window.__dfhCommand = function (cmd, args) {
    var app = window.__DFH_APP;
    if (!app) return null;
    try {
      switch (cmd) {
        case 'start': app.startSend(); return true;
        case 'pause': if (!app.paused) app.togglePause(); return true;
        case 'resume': if (app.paused) app.togglePause(); return true;
        case 'togglePause': app.togglePause(); return true;
        case 'toggleAutoSend': app.toggleAutoSend(); return true;
        case 'resetDay': app.resetDay(); return true;
        case 'setConfig':
          if (args && app.config) {
            app.config.update(args);
            if (app.parseUsers) app.parseUsers();
            if (app.scheduler && app.scheduler.refresh) app.scheduler.refresh();
          }
          return true;
        case 'setTargetUsers':
          if (args && typeof args.list === 'string' && app.config) {
            app.config.update({ targetUsernames: args.list });
            if (app.parseUsers) app.parseUsers();
            if (app.scheduler && app.scheduler.refresh) app.scheduler.refresh();
          }
          return true;
        case 'snapshot': return snapshot();
        case 'getUserList': return getUserList();
        case 'reload': try { location.reload(); } catch (e) {} return true;
        default: return null;
      }
    } catch (e) {
      emit('error', { msg: 'command ' + cmd + ' failed: ' + e.message });
      return null;
    }
  };

  function hook() {
    if (!window.__DFH_APP) { setTimeout(hook, 300); return; }
    var app = window.__DFH_APP;
    if (app.__dfhHooked) return;
    app.__dfhHooked = true;

    app.bus.on('log', function (e) { emit('log', e); });
    app.bus.on('state:change', function (s) { emit('state', s); });
    app.bus.on('message:sent', function (p) { emit('sent', p); });
    app.bus.on('message:failed', function (p) { emit('failed', p); });
    app.bus.on('all:done', function (p) { emit('done', p); });

    emit('ready', snapshot());
  }

  hook();
})();
