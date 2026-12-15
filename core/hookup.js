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
    // 头像抓取：不猜 DOM 结构/class 名，直接用「头像和名字在同一行」的几何事实定位。
    // 全文档图片按 y 坐标分桶（会话条目高 ≥56px，桶容差 ±24px 绝不会跨条目），
    // 名字所在桶内的头像尺寸图片就是本会话的：1 张 = 个人头像，2~4 张 = 群聊拼贴。
    function buildRowMap() {
      var rows = []; // { y, imgs: [] }
      function bucketOf(cy) {
        for (var i = 0; i < rows.length; i++) if (Math.abs(rows[i].y - cy) < 24) return i;
        rows.push({ y: cy, imgs: [] });
        return rows.length - 1;
      }
      var all = document.querySelectorAll('img');
      for (var k = 0; k < all.length; k++) {
        var im = all[k];
        var r = null;
        try { r = im.getBoundingClientRect(); } catch (e) { r = null; }
        if (!r || r.width < 4 || r.height < 4) continue;
        var srcAttr = String(im.currentSrc || im.src || im.getAttribute('data-src') || '');
        if (!/^(https?:|blob:)/i.test(srcAttr)) continue;
        // 头像尺寸（≥20px）才算；火花/等级/勋章等小图标尺寸都在 20px 以下
        var w = Math.max(r.width, im.naturalWidth || 0, im.width || 0);
        if (w < 20) continue;
        var idx = bucketOf(r.top + r.height / 2);
        rows[idx].imgs.push(srcAttr);
      }
      return rows;
    }
    function avatarOf(nameEl, rows) {
      var nr = null;
      try { nr = nameEl.getBoundingClientRect(); } catch (e) { nr = null; }
      if (!nr) return '';
      var cy = nr.top + nr.height / 2;
      var best = null, bestDist = 24;
      for (var i = 0; i < rows.length; i++) {
        var d = Math.abs(rows[i].y - cy);
        if (d < bestDist) { bestDist = d; best = rows[i]; }
      }
      if (best && best.imgs.length) {
        // 去重后最多取 4 张（群聊拼贴）
        var uniq = [];
        for (var m = 0; m < best.imgs.length && uniq.length < 4; m++) {
          if (uniq.indexOf(best.imgs[m]) < 0) uniq.push(best.imgs[m]);
        }
        return uniq.join('|');
      }
      // 背景图兜底：同行内任意非名字元素的 backgroundImage（轻量：只扫内联样式与 avatar 类）
      var cand = document.querySelectorAll('[style*="background"], [class*="avatar"], [class*="head"]');
      for (var j = 0; j < cand.length; j++) {
        if (cand[j].contains(nameEl)) continue;
        var cr = null;
        try { cr = cand[j].getBoundingClientRect(); } catch (e) { cr = null; }
        if (!cr || cr.width < 18 || cr.height < 18) continue;
        if (Math.abs(cr.top + cr.height / 2 - cy) >= 24) continue;
        var bg = '';
        try { bg = window.getComputedStyle(cand[j]).backgroundImage || ''; } catch (e) { bg = ''; }
        var mm = bg.match(/url\(["']?(https?:[^"')]+)["']?\)/);
        if (mm) return mm[1];
      }
      return '';
    }
    function scanVisible() {
      // 每轮扫描先建一次「行 → 图片」索引，避免逐条目重复全文档 rect 计算
      var rows = buildRowMap();
      var hit = 0, total = 0;
      document.querySelectorAll(ITEM_SEL).forEach(function (el) {
        var name = String(el.textContent || '').trim();
        add(name);
        if (!name) return;
        total++;
        // 只在还没有有效头像时写入，避免后扫到的空值覆盖已抓到的真实头像
        var got = avatarOf(el, rows);
        if (got && !avatars[name]) { avatars[name] = got; hit++; }
      });
      if (total > 0) {
        try { console.log('[DFH] 头像抓取: ' + hit + '/' + total + ' 条目有图，共 ' + rows.length + ' 行候选'); } catch (e) {}
      }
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
