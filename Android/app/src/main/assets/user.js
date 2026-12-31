

(function () {
  'use strict';
  console.log('[DFH] 续火花助手脚本已加载, URL:', location.href);

  // ============================================================
  // §1  Utils
  // ============================================================
  class Utils {
    static sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
    static today() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    static esc(str) { const el = document.createElement('span'); el.textContent = str; return el.innerHTML; }
    static httpGet(url, { timeout = 10000, responseType = 'text' } = {}) {
      return new Promise((ok, fail) => {
        const t = setTimeout(() => fail(new Error('请求超时')), timeout);
        GM_xmlhttpRequest({ method: 'GET', url, responseType,
          onload(r) { clearTimeout(t); r.status >= 200 && r.status < 300 ? ok(responseType === 'json' ? r.response : r.responseText) : fail(new Error(`HTTP ${r.status}`)); },
          onerror() { clearTimeout(t); fail(new Error('网络错误')); },
          ontimeout() { clearTimeout(t); fail(new Error('请求超时')); },
        });
      });
    }
    static httpPost(url, data, { timeout = 5000 } = {}) {
      return new Promise((ok, fail) => {
        const t = setTimeout(() => fail(new Error('请求超时')), timeout);
        GM_xmlhttpRequest({ method: 'POST', url, headers: { 'Content-Type': 'application/json' }, data: JSON.stringify(data),
          onload(r) { clearTimeout(t); ok(r); },
          onerror() { clearTimeout(t); fail(new Error('网络错误')); },
          ontimeout() { clearTimeout(t); fail(new Error('请求超时')); },
        });
      });
    }
    static download(filename, text) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      a.download = filename; document.body.appendChild(a); a.click();
      document.body.removeChild(a); URL.revokeObjectURL(a.href);
    }
    static tp(s) { const [h, m, sec] = s.split(':').map(Number); return { h, m, s: sec || 0 }; }
    /** 等待条件为真，带超时和轮询间隔 */
    static waitFor(fn, { timeout = 10000, interval = 200 } = {}) {
      return new Promise((resolve, reject) => {
        const start = Date.now();
        const check = () => {
          const result = fn();
          if (result) return resolve(result);
          if (Date.now() - start >= timeout) return reject(new Error('等待超时'));
          setTimeout(check, interval);
        };
        check();
      });
    }
  }

  // ============================================================
  // §2  EventBus
  // ============================================================
  class EventBus {
    #m = new Map();
    on(e, fn) { if (!this.#m.has(e)) this.#m.set(e, new Set()); this.#m.get(e).add(fn); return () => this.off(e, fn); }
    off(e, fn) { this.#m.get(e)?.delete(fn); }
    emit(e, d) { this.#m.get(e)?.forEach(fn => { try { fn(d); } catch (err) { console.error(`[DFH:${e}]`, err); } }); }
  }

  // ============================================================
  // §3  Storage
  // ============================================================
  class Storage {
    get(k, fb) { const v = GM_getValue(k); return v == null ? fb : v; }
    set(k, v) { GM_setValue(k, v); }
    remove(k) { GM_deleteValue(k); }
    keys() { return GM_listValues(); }
    clear() { for (const k of this.keys()) GM_deleteValue(k); }
  }

  // ============================================================
  // §4  Logger — 可配置等级
  // ============================================================
  class Logger {
    static LEVELS = { DEBUG: 0, INFO: 1, SUCCESS: 2, WARNING: 3, ERROR: 4 };
    static COLORS = { DEBUG: '#8e8e93', INFO: '#ff9f0a', SUCCESS: '#30d158', WARNING: '#ff9f0a', ERROR: '#ff453a' };
    #bus; #minLevel;
    constructor(bus, minLevel = 'DEBUG') { this.#bus = bus; this.#minLevel = Logger.LEVELS[minLevel] || 0; }
    #log(lv, msg) {
      if (Logger.LEVELS[lv] < this.#minLevel) return;
      const entry = { time: new Date().toLocaleTimeString(), level: lv, msg };
      this.#bus.emit('log', entry);
    }
    debug(m) { this.#log('DEBUG', m); }
    info(m) { this.#log('INFO', m); }
    success(m) { this.#log('SUCCESS', m); }
    warn(m) { this.#log('WARNING', m); }
    error(m) { this.#log('ERROR', m); }
  }

  // ============================================================
  // §5  Config — 带版本号和迁移
  // ============================================================
  class Config {
    static VERSION = 5;
    static MSG = Object.freeze({
      custom: '续火！！续火！！     🔥火花已续 [天数] 天',
      reignite: '续火！！！ 🔥火花已断     重燃中 [重燃进度]',
      expiring: '快点续火！！！ 火花还有 [剩余天数]消失了！',
    });
    static DEF = Object.freeze({
      configVersion: 5,
      baseMessage: '续火', sendTime: '00:01:00', sendTimeRandom: false,
      sendTimeRangeStart: '23:30:00', sendTimeRangeEnd: '00:30:00',
      maxRetryCount: 3, targetUsernames: '', userSearchTimeout: 15000,
      maxHistoryLogs: 300, pageLoadWaitTime: 5000, multiUserMode: 'sequential',
      fireDays: 1, lastFireDate: '', customMessage: Config.MSG.custom,
      reigniteMessage: Config.MSG.reignite,
      expiringMessage: Config.MSG.expiring,
      autoRetryInterval: 10, enableCallback: false, callbackPort: 7788,
      initialDelay: 30, theme: 'dark', panelTop: null, panelLeft: null, panelRight: null,
      panelHidden: true,
      autoSendEnabled: true,
    });
    #s; #l; #d = {};
    constructor(s, l) { this.#s = s; this.#l = l; this.load(); }
    get data() { return this.#d; }
    load() {
      let sv = this.#s.get('userConfig', null);
      if (sv && (!sv.configVersion || sv.configVersion < Config.VERSION)) {
        const oldVersion = Number(sv.configVersion || 0);
        this.#l.info(`配置迁移: v${oldVersion} → v${Config.VERSION}`);
        sv = { ...Config.DEF, ...sv, configVersion: Config.VERSION };
        if (oldVersion < 5 || sv.customMessage === '续火 | 火花已续 [天数] 天') sv.customMessage = Config.MSG.custom;
        if (oldVersion < 5 || sv.reigniteMessage === '续火 | 重燃中 [重燃进度]') sv.reigniteMessage = Config.MSG.reignite;
        if (oldVersion < 5 || sv.expiringMessage === '续火 | 火花即将消失 [剩余天数]') sv.expiringMessage = Config.MSG.expiring;
        this.#s.set('userConfig', sv);
      }
      this.#d = sv ? { ...Config.DEF, ...sv } : { ...Config.DEF };
      const sd = this.#s.get('fireDays', null); if (sd !== null) this.#d.fireDays = sd;
      const ld = this.#s.get('lastFireDate', null); if (ld !== null) this.#d.lastFireDate = ld;
    }
    save() { this.#s.set('userConfig', this.#d); this.#s.set('fireDays', this.#d.fireDays); this.#s.set('lastFireDate', this.#d.lastFireDate); }
    update(p) { Object.assign(this.#d, p); this.save(); }
    get hasTargetUsers() { return !!(this.#d.targetUsernames && this.#d.targetUsernames.trim()); }
  }

  // ============================================================
  // §6  Selector — 优先级管理 + 多策略
  // ============================================================
  class Selector {
    #m = new Map();
    reg(ns, s) { this.#m.set(ns, { ...s }); }
    get(ns, k) { return this.#m.get(ns)?.[k]; }
    all(ns) { return this.#m.get(ns) || {}; }
    /** 多策略查找：按优先级尝试多个选择器 */
    find(ns, key, parent = document) {
      const primary = this.get(ns, key);
      if (primary) {
        const el = parent.querySelector(primary);
        if (el) return el;
      }
      // 备用策略
      const fallbacks = this.get(ns, `${key}_fallbacks`) || [];
      for (const sel of fallbacks) {
        const el = parent.querySelector(sel);
        if (el) return el;
      }
      return null;
    }
  }

  // ============================================================
  // §7  DOM — 和 V1 一致：execCommand 优先 + DOM 兜底
  // ============================================================
  class DOM {
    #sel; #log;
    constructor(sel, log) { this.#sel = sel; this.#log = log; }
    $(s, p = document) { return p.querySelector(s); }
    $$(s, p = document) { return [...p.querySelectorAll(s)]; }

    /** P1: 等待元素出现（MutationObserver + 轮询混合，避免 React 复用 DOM 不触发） */
    wait(sel, timeout = 10000, parent = document) {
      return new Promise(resolve => {
        const el = parent.querySelector(sel);
        if (el) return resolve(el);
        let settled = false;
        const done = (v) => { if (settled) return; settled = true; obs.disconnect(); clearInterval(poller); clearTimeout(t); resolve(v); };
        const obs = new MutationObserver(() => { const f = parent.querySelector(sel); if (f) done(f); });
        obs.observe(parent === document ? document.documentElement : parent, { childList: true, subtree: true, attributes: true });
        const poller = setInterval(() => { const f = parent.querySelector(sel); if (f) done(f); }, 300);
        const t = setTimeout(() => done(null), timeout);
      });
    }

    /** 可靠点击：优先 el.click()，失败再用 MouseEvent */
    click(el) {
      if (!el) return false;
      try { el.click(); return true; } catch (_) {}
      try {
        const r = el.getBoundingClientRect();
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: document.defaultView, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
        return true;
      } catch (_) { return false; }
    }

    /**
     * 真实指针点击：按 pointerover→down→up→click 完整序列派发。
     * 抖音搜索结果行等 React 组件依赖指针序列，只发 click 会被吞掉（点了没反应、聊天窗口不打开）。
     */
    clickReal(el) {
      if (!el) return false;
      try { el.scrollIntoView && el.scrollIntoView({ block: 'center', inline: 'center' }); } catch (_) {}
      let cx = 0, cy = 0;
      try { const r = el.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; } catch (_) {}
      const base = { bubbles: true, cancelable: true, view: document.defaultView, clientX: cx, clientY: cy, button: 0 };
      const pointer = (type, extra) => {
        try {
          if (typeof PointerEvent === 'function') el.dispatchEvent(new PointerEvent(type, Object.assign({}, base, { pointerId: 1, pointerType: 'mouse', isPrimary: true }, extra)));
        } catch (_) { /* 环境不支持 PointerEvent 时忽略 */ }
      };
      const mouse = (type, buttons) => {
        try { el.dispatchEvent(new MouseEvent(type, Object.assign({}, base, { buttons }))); } catch (_) { /* ignore */ }
      };
      pointer('pointerover', { buttons: 0 }); mouse('mouseover', 0);
      pointer('pointerdown', { buttons: 1 }); mouse('mousedown', 1);
      try { el.focus && el.focus(); } catch (_) {}
      pointer('pointerup', { buttons: 0 }); mouse('mouseup', 0);
      const ok = this.click(el);
      pointer('pointerout', { buttons: 0 }); mouse('mouseout', 0);
      return ok;
    }

    /**
     * 当前聊天输入框：取「页面最下方那个可见的富文本编辑器」。
     * React 发送后会重建输入节点，旧节点有时仍留在文档里并保留旧文本，
     * 按选择器取第一个会一直读到旧内容，从而把已发出误判成「未清空」→ 重复发送。
     */
    bottomEditor() {
      const list = [];
      for (const e of document.querySelectorAll('[contenteditable="true"]')) {
        if (e.closest && (e.closest('#dfh-panel') || e.closest('#dfh-reopen'))) continue;
        let r = null;
        try { r = e.getBoundingClientRect(); } catch (_) { r = null; }
        if (!r || r.width < 40 || r.height < 10) continue;
        list.push({ e, bottom: r.bottom });
      }
      if (!list.length) return null;
      list.sort((a, b) => b.bottom - a.bottom);
      return list[0].e;
    }

    /** 键盘事件 */
    keyEvent(el, type, key, opts = {}) {
      el.dispatchEvent(new KeyboardEvent(type, { key, code: key === 'Enter' ? 'Enter' : '', keyCode: 13, which: 13, shiftKey: !!opts.shiftKey, bubbles: true, cancelable: true, composed: true }));
    }

    /** P0: 发送消息 — 页面事件 + 宿主真实 Enter，确保抖音真正触发 POST */
    enterToSend(editor) {
      editor.focus();
      ['keydown', 'keypress', 'keyup'].forEach(t => this.keyEvent(editor, t, 'Enter'));
      try {
        if (window.__dfhHost && typeof window.__dfhHost.emit === 'function') {
          window.__dfhHost.emit('pressEnter', '{}');
        }
      } catch (_) { /* ignore */ }
    }
    shiftEnter(el) { ['keydown', 'keypress', 'keyup'].forEach(t => this.keyEvent(el, t, 'Enter', { shiftKey: true })); }

    /** 可滚动容器查找 */
    findScrollContainer(itemSel) {
      const sample = this.$(itemSel);
      if (!sample) return null;
      let el = sample.parentElement;
      while (el && el !== document.body) {
        const s = window.getComputedStyle(el);
        if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 10) return el;
        el = el.parentElement;
      }
      return null;
    }

    /**
     * 编辑器是否为空（处理 <br>、<span data-empty="true">、&nbsp;、零宽字符等伪空形态）。
     * 注意 Slate 清空后的空态是带属性的标签，必须按「剥离所有标签后无可见字符」判断，
     * 不能只匹配无属性标签——误判会导致走破坏性兜底（innerHTML=''）打坏 Slate。
     */
    editorEmpty(editor) {
      const text = (editor.innerText || '').replace(/[\n\r\u200b-\u200f\u00a0\uFEFF]/g, '').trim();
      if (text.length > 0) return false;
      const html = (editor.innerHTML || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, '').replace(/[\s\u200b-\u200f\u00a0\uFEFF]/g, '').trim();
      return html.length === 0;
    }

    /**
     * P0: 彻底清空编辑器再返回——Slate 受控编辑器下 selectAll 常只选中部分内容，
     * 直接重输会把新内容和残留拼在一起（实测 17 字消息变 35 字）。逐级兜底：
     * 全选删除 → Selection API 全选删除 → 键盘级向后删除 → 清 DOM（最后手段，
     * 会打坏 Slate 内部状态，走到这步即使「清空成功」探针也大概率失败，宁可如实报错）。
     */
    async clearEditor(editor) {
      editor.focus(); this.click(editor); await Utils.sleep(60);
      let ok = false;
      try { ok = document.execCommand('selectAll') && document.execCommand('delete'); } catch (_) {}
      await Utils.sleep(80);
      if (!this.editorEmpty(editor)) {
        // 兜底 1：Selection API 全选编辑器内容后删除
        try {
          const sel = window.getSelection(); const range = document.createRange();
          range.selectNodeContents(editor);
          sel.removeAllRanges(); sel.addRange(range);
          document.execCommand('delete');
        } catch (_) {}
        await Utils.sleep(80);
      }
      if (!this.editorEmpty(editor)) {
        // 兜底 2：键盘级向后删除（编辑器最认这种输入路径）
        for (let i = 0; i < 60 && !this.editorEmpty(editor); i++) {
          try { document.execCommand('deleteContentBackward'); } catch (_) { break; }
          if (i % 20 === 19) await Utils.sleep(10);
        }
        await Utils.sleep(60);
      }
      if (!this.editorEmpty(editor)) {
        // 兜底 3（最后手段）：直接清 DOM 并触发 input，会打坏 Slate 内部状态
        try {
          editor.innerHTML = '';
          editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward', isComposing: false }));
        } catch (_) {}
        await Utils.sleep(80);
      }
      return this.editorEmpty(editor);
    }

    /**
     * P0: 输入消息（整行原子插入）
     *  - 先彻底清空编辑器并验证为空（没清干净绝不输入，避免残留拼接）
     *  - 每行用一次 insertText 原子写入 + 立即校验：Slate 走同一 beforeinput 在同一
     *    光标位置写入整行，不存在逐字符时两套光标各走各的错位（实测「续火！！…」
     *    被打成「火！！…续」、探针残留「·」都源于此）；失败退回整行单文本节点手动插入
     *  - 任意一行不符：清空编辑器如实返回 false，绝不带着错乱内容往下走
     *  - message 为空时仅执行清空（校验失败取消发送时用）
     */
    async inputMsg(editor, message) {
      if (!editor) return false;
      // 彻底清除所有前导空白和换行
      const msg = message.replace(/^[\s\u3000\uFEFF\xA0\n\r]+/, '').replace(/[\s\u3000\uFEFF\xA0\n\r]+$/, '');

      if (!await this.clearEditor(editor)) {
        this.#log.warn(`编辑器清空失败（残留="${(editor.innerText || '').slice(0, 20)}"），本次不输入`);
        return false;
      }
      if (!msg) return true;

      const flat = s => String(s || '').replace(/[\s\u200b-\u200f\u00a0\uFEFF]/g, '');
      const lines = msg.split('\n');
      let acc = '';
      for (let li = 0; li < lines.length; li++) {
        if (li > 0) { await Utils.sleep(30); this.shiftEnter(editor); await Utils.sleep(80); }
        const line = lines[li];
        if (!line) continue;
        acc += flat(line);

        if (document.activeElement !== editor) {
          editor.focus();
          const s0 = window.getSelection(); const r0 = document.createRange();
          r0.selectNodeContents(editor); r0.collapse(false);
          s0.removeAllRanges(); s0.addRange(r0);
        }

        // 整行一次 insertText（原子写入）
        let ok = false;
        try { ok = document.execCommand('insertText', false, line); } catch (_) {}
        await Utils.sleep(120);
        if (!ok || flat(editor.innerText) !== acc) {
          // 兜底：整行作为单个文本节点在光标处手动插入（同样原子，不会逐字符错位）
          const sel = window.getSelection();
          let range = (sel.rangeCount > 0 && editor.contains(sel.anchorNode))
            ? sel.getRangeAt(0)
            : (() => { const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false); sel.removeAllRanges(); sel.addRange(r); return r; })();
          const tn = document.createTextNode(line);
          range.insertNode(tn); range.setStartAfter(tn); range.setEndAfter(tn);
          sel.removeAllRanges(); sel.addRange(range);
          editor.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: line, inputType: 'insertText', isComposing: false }));
          await Utils.sleep(120);
        }
        if (flat(editor.innerText) !== acc) {
          this.#log.warn(`第 ${li + 1} 行写入不符（期望="${flat(line).slice(0, 20)}" 编辑器="${flat(editor.innerText).slice(0, 30)}"），清空重来`);
          await this.clearEditor(editor);
          return false;
        }
      }
      editor.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    /** React 受控输入框值设置 */
    setReactVal(input, value) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const last = input.value; setter.call(input, value);
      const tracker = input._valueTracker; if (tracker) tracker.setValue(last);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    /** 逐字符输入到 React 受控输入框（slow=true 放慢节奏，给页面搜索留反应时间） */
    async typeChars(input, text, slow = false) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      let cur = '';
      for (const ch of text) {
        cur += ch; setter.call(input, cur);
        const tracker = input._valueTracker; if (tracker) tracker.setValue(cur.slice(0, -1));
        input.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: ch, inputType: 'insertText' }));
        await Utils.sleep(slow ? 90 + Math.random() * 90 : 30 + Math.random() * 40);
      }
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    /**
     * 手机端兜底：execCommand 走浏览器真实编辑管线输入。
     * 合成 value+InputEvent 只是改了 DOM 值，部分 WebView 输入框页面的搜索逻辑
     * 不认这种合成输入（值落框但搜索面板永远不弹出）；insertText 由编辑管线产生
     * 真实 beforeinput/input 事件，任何框架都能收到。聊天编辑器在手机端同路径输入成功过。
     * 整串原子插入会让页面的去抖搜索一次收到「瞬间贴入」的值而弹不出面板
     * （输入框有名字但搜索永远不触发），因此固定逐字插入，一个字一个字打，
     * slow=true 时再放慢节奏（第二次尝试用），给搜索更多反应时间。
     */
    async typeViaCommand(input, text, slow = false) {
      try {
        input.focus();
        // 先清残留：全选删除，失败再逐字向后删
        let cleared = false;
        try { if (input.select) input.select(); cleared = document.execCommand('delete'); } catch (_) {}
        let guard = 0;
        while (String(input.value || '') && guard++ < 40) {
          try { if (!document.execCommand('deleteContentBackward')) break; } catch (_) { break; }
        }
        // 逐字符真实插入，绝不整串贴入
        for (const ch of text) {
          let c = false;
          try { c = document.execCommand('insertText', false, ch); } catch (_) {}
          if (!c) return false;
          await Utils.sleep(slow ? 90 + Math.random() * 90 : 40 + Math.random() * 50);
        }
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return String(input.value || '') === text;
      } catch (_) { return false; }
    }
  }

  // ============================================================
  // §8  StateMachine
  // ============================================================
  class FSM {
    #bus; #log; #cur = 'Idle'; #ac = null;
    constructor(bus, l) { this.#bus = bus; this.#log = l; }
    static T = Object.freeze({
      Idle: ['SearchingUser'], SearchingUser: ['SendMessage', 'Idle'],
      SendMessage: ['Success', 'Idle'], Success: ['SearchingUser', 'Idle'],
    });
    get state() { return this.#cur; }
    can(to) { return FSM.T[this.#cur]?.includes(to) || false; }
    go(to) {
      if (!this.can(to)) { this.#log.error(`非法转换: ${this.#cur} → ${to}`); return false; }
      this.#cancelTimeout(); const from = this.#cur; this.#cur = to;
      this.#log.debug(`状态: ${from} → ${to}`); this.#bus.emit('state:change', { from, to }); return true;
    }
    reset() { this.#cancelTimeout(); const p = this.#cur; this.#cur = 'Idle'; if (p !== 'Idle') this.#bus.emit('state:change', { from: p, to: 'Idle' }); }
    forceIdle() { this.#cancelTimeout(); const p = this.#cur; this.#cur = 'Idle'; if (p !== 'Idle') this.#bus.emit('state:change', { from: p, to: 'Idle' }); }
    #cancelTimeout() { if (this.#ac) { this.#ac.abort(); this.#ac = null; } }
  }

  // ============================================================
  // §9  SearchService — 多策略 + 精确匹配 + 验证
  // ============================================================
  class SearchService {
    #app; #dom; #log;
    constructor(app) { this.#app = app; this.#dom = app.dom; this.#log = app.logger; }

    async search(username) {
      // 硬超时兜底：任何一步卡死（浮层拦住搜索框、输入不响应、请求不返回）都不能把
      // 引擎永久挂在 SearchingUser 上——超时按失败上报，交给上层重试/跳过换下一个好友
      const guard = new Promise(resolve => setTimeout(() => resolve({ ok: false, error: '搜索超时' }), 75000));
      return Promise.race([this.#searchWithRetry(username), guard]);
    }

    async #searchWithRetry(username) {
      // 0. 会话列表直查：左侧列表里能直接看到的好友不必依赖搜索面板——
      // 点行即进聊天，绕开「输入落框但结果面板不弹」整类卡死问题
      if (await this.#tryConversationList(username)) return { ok: true };
      this.#log.info('会话列表（含滚动）未命中，转搜索输入');
      for (let attempt = 0; attempt < 2; attempt++) {
        const r = await this.#doSearch(username, attempt);
        if (r.ok || r.permanent || attempt === 1) return r;
        if (r.warmup) {
          this.#log.info('首次搜索未找到入口，预热后重试');
          await Utils.sleep(800);
          continue;
        }
        return r;
      }
      return { ok: false, error: '未找到聊天按钮' };
    }

    /** 聊天窗口是否还开着（编辑器可见即视为开着） */
    #chatOpen() {
      const ed = this.#dom.$('[data-slate-editor="true"][contenteditable="true"]') ||
                 this.#dom.$('[contenteditable="true"]');
      return !!(ed && this.#isVisible(ed));
    }

    /**
     * 会话列表直查：在左侧最近会话里按昵称找目标好友并点击进入聊天。
     * 列表是虚拟渲染——可见区域往往只有最近几条，目标在下面时需要滚动加载，
     * 所以逐轮扫描 + 向下滚动（最多 14 轮 × 350ms），扫完把列表滚回顶部。
     * 标题取类名恰以 Itemtitle 结尾的节点（titleWrapper 同样含 "Itemtitle"
     * 子串，用结尾锚点区分）；昵称归一化后精确相等或目标以昵称为前缀即命中。
     * 找不到 / 点错（标题不匹配）都返回 false，走正常搜索流程兜底。
     */
    async #tryConversationList(username) {
      try {
        const target = this.#norm(username);
        if (!target) return false;
        const scanOnce = () => [...document.querySelectorAll('[class*="Itemtitle"]')]
          .filter(el => this.#isVisible(el) && !this.#ownUi(el) &&
            /(^|\s)\S*Itemtitle$/.test(String(el.className || '').trim()));
        for (let round = 0; round < 14; round++) {
          for (const t of scanOnce()) {
            const s = this.#norm(t.textContent);
            if (!s || (s !== target && !target.startsWith(s))) continue;
            const row = t.closest('[class*="ConversationItem"]');
            if (!row) continue;
            const h = row.getBoundingClientRect().height;
            if (h <= 0 || h > 200) continue; // 行高护栏：防误点容器
            this.#log.info(`会话列表中直接找到 ${username}，跳过搜索输入`);
            this.#dom.clickReal(row);
            const editorReady = await this.#waitForChatReady(4000);
            if (!editorReady) continue;
            const st = await this.#app.chatService.waitForChatTarget(username, 4000);
            if (st === 'match') return true;
            this.#log.warn('会话列表命中但聊天对象不匹配，退回搜索流程');
            await this.#backToList();
            return false;
          }
          // 当前可见区域没有 → 滚动加载更多；滚到底就停
          const cont = document.querySelector('[class*="conversationConversationListwrapper"], [class*="conversation-list"]') ||
                       scanOnce()[0]?.closest('[class*="List"]');
          if (!cont || cont.scrollHeight <= cont.clientHeight + 8) break;
          if (cont.scrollTop + cont.clientHeight >= cont.scrollHeight - 8) break;
          cont.scrollTop = Math.min(cont.scrollTop + 520, cont.scrollHeight);
          await Utils.sleep(350);
        }
        // 恢复列表到顶部，避免残留滚动位置影响后续操作
        const cont = document.querySelector('[class*="conversationConversationListwrapper"], [class*="conversation-list"]');
        if (cont) { try { cont.scrollTop = 0; } catch (_) {} }
      } catch (e) {
        this.#log.debug(`会话列表直查异常: ${e.message}`);
      }
      return false;
    }

    /** 回到会话列表：进入聊天后搜索框会被聊天页盖住甚至卸载，
     *  不先退出就一直找不到搜索入口（表现就是「卡在搜索界面、打不了字、按不了回车」） */
    async #backToList() {
      if (!this.#chatOpen()) return false;
      this.#log.warn('当前仍停在聊天窗口，先退回会话列表');
      for (let i = 0; i < 3; i++) {
        try {
          document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true }));
        } catch (_) { /* ignore */ }
        await Utils.sleep(300);
        if (!this.#chatOpen()) return true;
        const back = this.#dom.$$('[class*="back" i], [aria-label*="返回"], [class*="Back"]')
          .find(el => this.#isVisible(el) && !this.#ownUi(el) && !el.closest('[contenteditable="true"]'));
        if (back) { this.#dom.clickReal(back); await Utils.sleep(400); }
        if (!this.#chatOpen()) return true;
      }
      return !this.#chatOpen();
    }

    /** 每轮搜索前清理：关掉上一轮残留的搜索浮层/弹层，避免遮罩挡住搜索框 */
    async #preparePage() {
      try {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true }));
      } catch (_) { /* ignore */ }
      await Utils.sleep(120);
    }

    /** 点击搜索框后页面会弹全屏搜索浮层并重建输入节点，继续用旧引用必然「落框失败」，
     *  这里返回当前真正可见、正在接收输入的那个输入框 */
    #resolveLiveInput(prev) {
      const act = document.activeElement;
      if (act && (act.tagName === 'INPUT' || act.isContentEditable) && this.#isVisible(act) && !this.#ownUi(act)) return act;
      const list = this.#dom.$$('input[type="text"], input:not([type])')
        .filter(el => this.#isVisible(el) && !this.#ownUi(el));
      return list.find(el => el === prev) ||
        list.find(el => String(el.placeholder || '').includes('搜索')) ||
        list[0] || prev;
    }

    /** P0: 是否引擎自己的悬浮面板（#dfh-panel 与抖音页面同文档）——
     *  面板日志文本包含用户名和「发消息」等字样，不排除会被搜索兜底当成结果行点击，
     *  这是「聊天窗口未就绪，点了『12:26:04聊天窗口未就绪…』类名 dfh-log」的根源 */
    #ownUi(el) {
      try { return !!el.closest('#dfh-panel'); } catch (_) { return false; }
    }

    async #doSearch(username, attempt) {
      this.#log.info(`搜索用户: ${username}`);
      try {
        await this.#preparePage();
        let inputs = await this.#findSearchInputs();
        if (!inputs.length) {
          // 上一位好友的聊天窗口还停着 → 搜索框被盖住/卸载，先退回列表再找
          if (await this.#backToList()) inputs = await this.#findSearchInputs();
        }
        if (!inputs.length) {
          this.#log.warn('页面上找不到可用的搜索框（会话列表可能被聊天页覆盖）');
          return { ok: false, error: '未找到搜索框', warmup: attempt === 0 };
        }

        // 逐个候选框尝试：某个框输入落不进去（死的/聊天记录搜索框）或出不了结果就换下一个
        // 每个候选框内最多 2 轮：常规逐字输入 → 放慢逐字重输（给页面搜索更久反应时间）
        let item = null, si = inputs[0], landed = false;
        for (let idx = 0; idx < inputs.length && !item; idx++) {
          si = inputs[idx];
          if (idx > 0) this.#log.warn(`搜索框 #${idx} 无结果，换候选框 #${idx + 1} 重试`);
          // 已被页面卸载的游离节点（残留面板关闭时会被卸载）直接跳过
          if (!si.isConnected) { this.#log.warn(`搜索框 #${idx + 1} 已从页面移除，跳过`); continue; }
          for (let round = 0; round < 2 && !item; round++) {
            // 第 2 轮前若聊天窗还开着，先退回会话列表再放慢重输——
            // 否则回车兜底会被聊天页的全局按键处理器吃掉（弹「不能发送空白消息」）
            if (round > 0 && this.#chatOpen()) await this.#backToList();
            const slow = round === 1 || attempt === 1;
            si.focus(); this.#dom.click(si); await Utils.sleep(150);
            // 点搜索框可能弹出全屏搜索浮层并重建输入节点，重新解析当前真正可见的输入框
            si = this.#resolveLiveInput(si);
            this.#dom.setReactVal(si, ''); await Utils.sleep(200);
            // 手机端：真实编辑管线逐字输入（一个字一个字打，不整串贴入）
            landed = await this.#dom.typeViaCommand(si, username, slow) && this.#typedOk(si, username);
            if (!landed) await this.#dom.typeChars(si, username, slow);
            await Utils.sleep(150);
            // 输入落框校验：没落进去立即换下一个候选，不白白等回车和结果超时
            if (!this.#typedOk(si, username)) {
              this.#log.warn(`输入未落框（候选 #${idx + 1} 第 ${round + 1} 轮，类名 ${String(si.className || si.tagName).slice(0, 50)}），换下一个搜索框`);
              this.#dom.setReactVal(si, '');
              break;
            }
            this.#log.info(`已输入: ${username}${slow ? '（慢速档）' : ''}`);

            // 逐字输入已产生完整 input 事件流，页面搜索多半随输入去抖触发：
            // 先等结果面板自己弹出，弹不出来再回车兜底；仍不出结果就进下一轮慢速重输
            item = await this.#waitForSearchResult(username, slow ? 3500 : 2500);
            if (item) { this.#log.info('输入即出结果，跳过回车'); break; }
            await this.#pressEnter(si);
            item = await this.#waitForSearchResult(username, 6000);
            if (!item && round === 0) {
              this.#log.warn('第 1 轮未出结果，清空后放慢节奏重输再试');
              this.#dom.setReactVal(si, '');
              await Utils.sleep(400);
            }
          }
          if (!item) this.#dom.setReactVal(si, '');
        }

        // P1: 只有在没有任何匹配结果时才判定用户不存在
        if (!item && this.#checkNoUser()) {
          this.#dom.setReactVal(si, '');
          return { ok: false, error: '用户不存在', permanent: true };
        }

        // 优先点击搜索结果里的「发消息」，找不到结果行时再兜底查找按钮
        if (item) {
          const itemBtn = this.#findButtonInResult(item);
          if (itemBtn) {
            this.#log.info('已点击「发消息」按钮');
            itemBtn.focus(); await Utils.sleep(50); this.#dom.clickReal(itemBtn);
          } else {
            this.#log.info('已点击搜索结果行');
            this.#dom.clickReal(item);
          }
        } else {
          const btn = await this.#findChatBtn(3000);
          if (btn) {
            this.#log.info('已点击聊天入口按钮');
            btn.focus(); await Utils.sleep(50); this.#dom.clickReal(btn);
          } else {
            const candidates = this.#dom.$$('[class*="SearchPanelitem"], [class*="search-result"], [class*="SearchResult"], [class*="item"], [class*="Item"]').filter(el => this.#isVisible(el));
            const sample = candidates.slice(0, 5).map(el => String(el.className || el.tagName).slice(0, 80)).join(' | ');
            // 文本采样：判断目标名到底渲染出来了没有（渲染了说明是匹配逻辑问题，没渲染说明结果面板没打开）
            const texts = [];
            for (const el of candidates) {
              const t = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 20);
              if (t && !texts.includes(t)) texts.push(t);
              if (texts.length >= 8) break;
            }
            // 落框状态在输入时已记录（此处读到的是清空后的值，不能再拿来判断是否落框）
            this.#log.warn(`未匹配到搜索结果（已试 ${inputs.length} 个搜索框，输入${landed ? '已落框但未出结果面板' : '疑似未落框'}），可见候选 ${candidates.length} 个${sample ? '，类名: ' + sample : ''}${texts.length ? '，文本: ' + texts.join(' | ') : ''}`);
            this.#dom.setReactVal(si, '');
            return { ok: false, error: '未找到聊天按钮', warmup: attempt === 0 };
          }
        }

        // P0: 等待编辑器真正出现，而非固定 sleep
        let editorReady = await this.#waitForChatReady(4000);
        if (!editorReady) {
          // 首次点击可能被页面遮罩/异步渲染吞掉，换一个落点再点一次（发消息按钮优先，其次结果行）
          const again = (item && (this.#findButtonInResult(item) || item)) || await this.#findChatBtn(1500);
          if (again) {
            this.#log.warn('聊天窗口未就绪，再次点击结果');
            this.#dom.clickReal(again);
            editorReady = await this.#waitForChatReady(6000);
          }
          // 手机端实测：有的好友点结果行会落到个人页/无反应，全屏找「发消息」按钮兜底
          if (!editorReady) {
            const btn = await this.#findChatBtn(1500);
            if (btn) {
              this.#log.warn('窗口仍未就绪，兜底点击「发消息」按钮');
              this.#dom.clickReal(btn);
              editorReady = await this.#waitForChatReady(4000);
            }
          }
        }
        if (!editorReady) {
          // 记录点的是哪一行、有没有「发消息」按钮，远程定位「点了没反应」类问题
          const dbg = item
            ? `点了「${(item.textContent || '').trim().slice(0, 24)}」类名 ${String(item.className).slice(0, 50)}${this.#findButtonInResult(item) ? '（行内有发消息按钮）' : '（行内无发消息按钮）'}`
            : '无匹配结果行';
          this.#log.warn(`聊天窗口未就绪，${dbg}`);
          return { ok: false, error: '聊天窗口未打开', warmup: attempt === 0 };
        }

        // P0: 验证聊天对象 — 标题不对说明窗口没切换成功，返回失败交由上层重试
        if (await this.#app.chatService.waitForChatTarget(username, 4000) === 'mismatch') {
          const actual = this.#app.chatService.currentChatTitle();
          this.#log.warn(`聊天对象不匹配: 期望 ${username}，实际 ${actual || '(读不到)'}`);
          return { ok: false, error: '聊天对象不匹配', warmup: attempt === 0 };
        }
        this.#log.success(`已进入 ${username} 的聊天`);
        return { ok: true };
      } catch (e) {
        const at = String(e.stack || '').split('\n')[1] || '';
        this.#log.error(`搜索失败: ${e.message}${at ? ' @ ' + at.trim().slice(0, 140) : ''}`);
        return { ok: false, error: e.message };
      }
    }

    /** P1: 检测搜索结果是否显示"未找到用户" */
    #checkNoUser() {
      const noResultSelectors = [
        '[class*="no-result"]', '[class*="noResult"]', '[class*="empty-result"]',
        '[class*="search-empty"]', '[class*="not-found"]'
      ];
      for (const sel of noResultSelectors) {
        const el = document.querySelector(sel);
        if (el && el.offsetParent !== null && el.textContent.includes('未找到')) return true;
      }
      // 通用检测：搜索结果区域显示"未找到"或"无结果"
      const searchPanel = document.querySelector('[class*="SearchPanel"], [class*="search-panel"]');
      if (searchPanel && searchPanel.offsetParent !== null) {
        const text = searchPanel.textContent || '';
        if (text.includes('未找到相关用户') || text.includes('无搜索结果') || text.includes('没有找到')) return true;
      }
      return false;
    }

    /** P0: 等待聊天窗口就绪（编辑器出现 + 可交互） */
    async #waitForChatReady(timeout) {
      try {
        await Utils.waitFor(() => {
          const editor = document.querySelector('[data-slate-editor="true"][contenteditable="true"]') ||
                         document.querySelector('[contenteditable="true"][class*="editor"]') ||
                         document.querySelector('[contenteditable="true"][class*="Editor"]') ||
                         document.querySelector('[contenteditable="true"]') ||
                         document.querySelector('[role="textbox"]');
          return editor && editor.offsetParent !== null ? editor : null;
        }, { timeout, interval: 300 });
        return true;
      } catch (_) { return false; }
    }

    /** P1: 规范化字符串 — 去空格、去@、转小写 */
    /** 归一化：先剥离组合变音符/零宽字符/变体选择符（特殊符号昵称必备），
     *  再去空白与常见分隔符，最后转小写 */
    #norm(s) {
      return (s || '')
        .replace(/[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\uFE00-\uFE0F\u200B-\u200F\u2060-\u2064\uFEFF]/g, '')
        .replace(/[\s@\-_]/g, '')
        .toLowerCase();
    }

    /** 多策略收集可见搜索框候选（按优先级去重排序）。
     *  手机端实测：进入聊天窗口后页面里会出现聊天记录搜索框，输入落进去
     *  永远不会出会话搜索结果，所以会话列表头部的结构化选择器必须排在
     *  泛化选择器前面，并且配合输入落框校验逐个候选尝试 */
    async #findSearchInputs() {
      const selectors = [
        '.searchSearchInputinput_box input',
        '.LeftPanelHeadersearch input',
        'input.semi-input[placeholder="搜索"][type="text"]',
        'input[placeholder="搜索"]',
        'input[type="text"][class*="search"]',
        'input[type="text"][class*="Search"]',
      ];
      try { await this.#dom.wait(selectors[0], 1500); } catch (_) { /* 没有首选框就靠下面的兜底 */ }
      const seen = new Set(); const out = [];
      for (const sel of selectors) {
        for (const el of this.#dom.$$(sel)) {
          if (seen.has(el) || !this.#isVisible(el)) continue;
          seen.add(el); out.push(el);
        }
      }
      if (!out.length) {
        for (const inp of this.#dom.$$('input[type="text"]')) {
          if (this.#isVisible(inp) && inp.placeholder) out.push(inp);
        }
      }
      return out;
    }

    /** 输入是否真的落框：手机端 WebView 里部分输入框是死的/不是会话搜索框，
     *  值落不进去或落进去不触发结果面板，必须逐字输入后校验再继续 */
    #typedOk(si, username) {
      const v = String(si.value !== undefined && si.value !== null ? si.value : (si.textContent || ''));
      return !!v && this.#norm(v).includes(this.#norm(username));
    }

    #isVisible(el) {
      if (!el || el.offsetParent === null) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }

    /** 触发真实 Enter：页面事件 + 宿主键盘事件双保险 */
    async #pressEnter(el) {
      // P0: 聊天窗口还开着时，合成 Enter 会冒泡到页面的全局按键处理器，
      // 被当成「发送聊天消息」→ 编辑器是空的 → 弹「不能发送空白消息」，
      // 搜索照样不触发（用户实测）。此时跳过回车兜底，靠逐字输入的 input
      // 事件流触发去抖搜索
      if (this.#chatOpen()) {
        this.#log.warn('聊天窗口仍开着，跳过搜索回车兜底（避免被当作发送消息）');
        return;
      }
      try { el.focus(); } catch (_) {}
      ['keydown', 'keypress', 'keyup'].forEach(t => this.#dom.keyEvent(el, t, 'Enter'));
      // 部分搜索框依赖 WebKit 的 search 事件触发查询
      try { el.dispatchEvent(new Event('search', { bubbles: true })); } catch (_) { /* ignore */ }
      try {
        if (window.__dfhHost && typeof window.__dfhHost.emit === 'function') {
          window.__dfhHost.emit('pressEnter', '{}');
        }
      } catch (_) { /* ignore */ }
      this.#log.info('已触发搜索回车');
      await Utils.sleep(350);
    }

    /** 轮询等待搜索结果出现 */
    async #waitForSearchResult(username, timeout) {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        const item = this.#findSearchResult(username);
        if (item) return item;
        await Utils.sleep(150);
      }
      return null;
    }

    /** 在节点内查找「发消息 / 聊天」按钮 */
    #findButtonInResult(item) {
      if (!item) return null;
      const nodes = item.querySelectorAll('button, [role="button"], [class*="btn"], [class*="button"], [class*="chat"], span');
      for (const node of nodes) {
        const text = (node.textContent || '').trim();
        if (this.#ownUi(node)) continue;
        if (node.offsetParent !== null && (text === '发消息' || text === '聊天' || text.includes('发消息'))) return node;
      }
      return null;
    }

    /** 查找聊天按钮 */
    async #findChatBtn(timeout) {
      const sels = [
        'div[class*="SearchPanelitemchat_btn"]',
        '[class*="chat_btn"]',
        '[class*="chat-btn"]',
        '[class*="chatButton"]',
        '[class*="SearchPanel"] [class*="btn"]',
        '[class*="search"] button',
        'button',
        '[role="button"]',
      ];
      const start = Date.now();
      while (Date.now() - start < timeout) {
        for (const sel of sels) {
          for (const btn of this.#dom.$$(sel)) {
            if (btn.offsetParent === null) continue;
            if (this.#ownUi(btn)) continue;
            const text = btn.textContent || '';
            const isChatSel = /chat/i.test(sel);
            if (isChatSel || text.includes('聊天') || text.includes('发消息')) return btn;
          }
        }
        await Utils.sleep(200);
      }
      return null;
    }

    /** P0: 精确匹配搜索结果，并向上找到包含「发消息」按钮的整行 */
    #findSearchResult(username) {
      const norm = this.#norm(username);
      if (!norm) return null;
      const isUsableRow = row => {
        if (!row || row.offsetParent === null) return false;
        if (row.closest('input, textarea, [contenteditable="true"]')) return false;
        if (row.querySelector('input, textarea, [contenteditable="true"]')) return false;
        return true;
      };
      // 行高护栏：真实结果行高 ≤200px；超过就是列表容器（点中心会落到别人的行上，
      // 这是「期望 A 实际 B」反复出现的主要根源）
      const rowSizeOk = row => {
        const h = row.getBoundingClientRect().height;
        return h > 0 && h <= 200;
      };

      // 优先精确搜索结果类名：先找完全相等的行，再退回模糊包含（单字昵称防误配）
      const primaryRows = this.#dom.$$('[class*="SearchPanelitem"], [class*="search-result"], [class*="SearchResult"]').filter(r => isUsableRow(r) && rowSizeOk(r) && !this.#ownUi(r));
      for (const exactPass of [true, false]) {
        for (const row of primaryRows) {
          const t = this.#norm(row.textContent);
          if (exactPass ? t !== norm : (t !== norm && !t.includes(norm) && !norm.includes(t))) continue;
          if (this.#findButtonInResult(row)) return row;
        }
      }

      // 兜底：从昵称节点向上找包含「发消息」的完整结果行。
      // 有搜索面板时只在面板内找——全文档扫会把右侧聊天窗口里的消息文本
      // （昵称与聊天内容可能包含同样的字）当成结果行，点了自然切不过去，
      // 这是「期望 A 实际 B」串台反复出现的根源
      const panel = document.querySelector('[class*="SearchPanel"], [class*="search-panel"]');
      const scope = panel || document;
      let best = null, bestScore = Infinity;
      for (const el of scope.querySelectorAll('[class*="name"], [class*="title"], [class*="nickname"], span, p')) {
        if (!this.#isVisible(el)) continue;
        if (this.#ownUi(el)) continue;
        if (el.closest('input, textarea, [contenteditable="true"]')) continue;
        // 无面板时的全文档兜底：排除右侧聊天窗口与消息区，聊天内容不是搜索结果
        if (!panel && el.closest('[class*="RightPanel"], [class*="right-panel"], [class*="message"], [class*="Message"], [class*="msg-item"], [class*="chat-message"]')) continue;
        const t = this.#norm(el.textContent);
        if (!t) continue;
        const exact = t === norm;
        if (!exact && !t.includes(norm) && !norm.includes(t)) continue;
        let row = el.closest('[class*="item"], [class*="Item"], [class*="result"], [class*="Result"], [class*="conversation"], [class*="Conversation"], li, [role="option"], [role="listitem"]');
        if (!row) row = el.parentElement;
        if (!isUsableRow(row)) continue;
        let cur = row;
        for (let i = 0; i < 6 && cur && cur !== document.body; i++) {
          if (this.#findButtonInResult(cur)) { if (rowSizeOk(cur)) row = cur; break; }
          cur = cur.parentElement;
        }
        if (!isUsableRow(row) || !rowSizeOk(row)) continue;
        const a = row.closest('a[href]');
        if (a && !/^(https?:|javascript:|#)/i.test(a.getAttribute('href') || '')) continue;
        const hasChatBtn = !!this.#findButtonInResult(row);
        // 精确匹配严格优先于模糊包含：单字昵称不再被「包含同字的别的内容」抢走
        const score = (exact ? 0 : 100) + (hasChatBtn ? 0 : 1000) + (row.textContent || '').length;
        if (score < bestScore) { best = row; bestScore = score; }
        if (exact && hasChatBtn) break;
      }
      return best;
    }
  }

  // ============================================================
  // §10 ChatService — 多策略火花天数 + 备用 Selector
  // ============================================================
  class ChatService {
    #dom; #sel;
    constructor(app) { this.#dom = app.dom; this.#sel = app.selector; }

    /** 读取当前聊天用户的火花状态（天数 / 重燃中 / 即将消失） */
    readFireDays() {
      const sels = [
        '.RightPanelHeadertitleContainer .commonStreaknormalText',
        '[class*="RightPanel"] [class*="commonStreak"]',
        '[class*="RightPanelHeadertitle"] [class*="streak"]',
        '[class*="RightPanelHeadertitle"] [class*="fire"]',
        '[class*="RightPanel"] [class*="Streak"]',
        '[class*="right-panel"] [class*="streak"]',
      ];
      const texts = [];
      for (const sel of sels) {
        for (const el of this.#dom.$$(sel)) {
          const push = v => { const t = String(v || '').trim(); if (t) texts.push(t); };
          push(el.textContent);
          push(el.getAttribute && el.getAttribute('title'));
          push(el.getAttribute && el.getAttribute('aria-label'));
        }
      }
      const header = this.#dom.$('.RightPanelHeadertitleContainer') ||
                     this.#dom.$('[class*="RightPanelHeadertitle"]') ||
                     this.#dom.$('[class*="RightPanel"] [class*="title"]');
      if (header) texts.push(header.innerText || header.textContent || '');

      // 兜底：扫聊天头部区域的叶子节点。火花图标与数字常拆成独立节点，
      // 不在这几个已知类名里，只扫头部可避免把消息列表里的数字（时间、天数）误当成火花。
      const head = this.#dom.$('.RightPanelHeader') ||
                   this.#dom.$('[class*="RightPanelHeader"]') ||
                   this.#dom.$('[class*="RightPanel"] [class*="Header"]');
      if (head) {
        for (const el of head.querySelectorAll('span, div, p, em, b')) {
          if (el.children && el.children.length) continue;
          const t = String(el.textContent || '').trim();
          if (t && t.length <= 16) texts.push(t);
        }
      }
      if (!texts.length) return { days: 0, reignite: null, expiring: null };

      // 重燃 / 即将消失优先，避免把 1/3 误判成 1 天
      for (const text of texts) {
        const r = this.#parseStreak(text);
        if (r.reignite || r.expiring) return r;
      }
      let best = { days: 0, reignite: null, expiring: null };
      for (const text of texts) {
        const r = this.#parseStreak(text);
        if (r.days > best.days) best = r;
      }
      return best;
    }

    /** 等待右侧面板更新为目标用户后再读取火花状态 */
    async readFireDaysForUser(username, timeout = 5000) {
      try {
        await Utils.waitFor(() => {
          const titleEl = this.#dom.$('.RightPanelHeadertitleContainer [class*="title"]') ||
                          this.#dom.$('[class*="RightPanelHeadertitle"] [class*="title"]') ||
                          this.#dom.$('[class*="RightPanel"] [class*="name"]') ||
                          this.#dom.$('[class*="RightPanel"] [class*="title"]');
          if (!titleEl) return false;
          const title = (titleEl.textContent || '').replace(/[\s@\-_]/g, '').toLowerCase();
          const target = (username || '').replace(/[\s@\-_]/g, '').toLowerCase();
          return title.includes(target) || target.includes(title);
        }, { timeout, interval: 300 });
      } catch (_) { /* 超时也继续读取 */ }
      // 标题切换后火花数字往往还要一拍才渲染：给几次机会再放弃，
      // 否则会出现“有的用户能读到天数、有的读不到”的随机现象
      let last = { days: 0, reignite: null, expiring: null };
      for (let i = 0; i < 4; i++) {
        last = this.readFireDays();
        if (last.days > 0 || last.reignite || last.expiring) return last;
        await Utils.sleep(i === 0 ? 600 : 380);
      }
      return last;
    }

    /** 解析火花状态：正常天数 / 重燃中 X/Y / X天后消失 */
    #parseStreak(text) {
      if (!text) return { days: 0, reignite: null, expiring: null };
      const t = String(text).replace(/[\u00A0\u3000\s]+/g, ' ').trim();
      const reigniteMatch = t.match(/重燃中?\s*(\d+)\s*\/\s*(\d+)/) ||
                            t.match(/(\d+)\s*\/\s*(\d+)[^\d]{0,6}重燃/);
      if (reigniteMatch) {
        return { days: 0, reignite: { current: parseInt(reigniteMatch[1], 10), total: parseInt(reigniteMatch[2], 10) }, expiring: null };
      }
      const expiringMatch = t.match(/(\d+)\s*天后消失/) ||
                            t.match(/还剩\s*(\d+)\s*天/) ||
                            t.match(/剩余\s*(\d+)\s*天/);
      if (expiringMatch) {
        return { days: 0, reignite: null, expiring: { remaining: parseInt(expiringMatch[1], 10) } };
      }
      const daysMatch = t.match(/(\d+)\s*天/) ||
                        t.match(/火花[^\d]{0,6}(\d+)/) ||
                        t.match(/🔥\s*(\d+)/) ||
                        // 叶子节点常见「数字单独成节点」：只接受纯数字或很短的文本，
                        // 避免把「2 小时前在线」这类内容误读成火花天数
                        (/^\d{1,5}$/.test(t) ? t.match(/^(\d{1,5})$/) :
                          (t.length <= 10 ? t.match(/(\d{1,5})(?!\s*(?:小时|分钟|秒|分|时|刻))/) : null));
      const days = daysMatch ? parseInt(daysMatch[1], 10) : 0;
      return { days: isNaN(days) ? 0 : days, reignite: null, expiring: null };
    }

    /** P1: 多策略定位编辑器 */
    async findEditor(timeout = 15000) {
      const selectors = [
        'div[data-slate-editor="true"][contenteditable="true"]',
        '[contenteditable="true"][class*="editor"]',
        '[contenteditable="true"][class*="Editor"]',
        '[contenteditable="true"][class*="input"]',
        '[contenteditable="true"][class*="chat"]',
      ];
      for (const sel of selectors) {
        const el = await this.#dom.wait(sel, timeout / selectors.length);
        if (el) return el;
      }
      // 最终兜底
      for (const el of this.#dom.$$('[contenteditable="true"]')) {
        if (el.offsetParent !== null) return el;
      }
      return null;
    }

    async scrollTop() {
      const list = await this.#dom.wait('[class*="conversationConversationListwrapper"], [class*="conversation-list"]', 3000);
      if (list) { await Utils.sleep(300); list.scrollTop = 0; }
    }

    /** P0: 聊天对象匹配状态：match=匹配 / mismatch=标题存在但不匹配 / unknown=读不到标题 */
    chatTargetState(username) {
      const nameEl = this.#dom.$('.RightPanelHeadertitleContainer [class*="title"]') ||
                      this.#dom.$('[class*="chat-title"]');
      if (!nameEl) return 'unknown';
      // 与搜索侧 #norm 同规则：剥离组合变音符/零宽字符后比较，特殊符号昵称才对得上
      const norm = s => (s || '')
        .replace(/[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\uFE00-\uFE0F\u200B-\u200F\u2060-\u2064\uFEFF]/g, '')
        .replace(/[\s@\-_…⋯]/g, '')
        .toLowerCase();
      const chatName = norm(nameEl.textContent);
      const target = norm(username);
      if (chatName === target) return 'match';
      // 手机端窗口窄，标题可能被截断少一个字（用户实测）：标题是目标名的前缀也视为匹配；
      // 反向不放宽——标题比目标多字时仍算 mismatch，避免「张三」误配「张三丰」
      if (chatName && target.startsWith(chatName)) return 'match';
      return 'mismatch';
    }

    /** 读取当前聊天窗口标题原文（用于不匹配时写日志定位差异），读不到返回 null */
    currentChatTitle() {
      const nameEl = this.#dom.$('.RightPanelHeadertitleContainer [class*="title"]') ||
                      this.#dom.$('[class*="chat-title"]');
      return nameEl ? (nameEl.textContent || '').trim() : null;
    }

    /** P0: 等待聊天标题切换为目标用户（标题渲染常有延迟），超时返回最终状态 */
    async waitForChatTarget(username, timeout = 5000) {
      const start = Date.now();
      let state = 'unknown';
      while (Date.now() - start < timeout) {
        state = this.chatTargetState(username);
        if (state === 'match') return state;
        await Utils.sleep(300);
      }
      return state;
    }
  }

  // ============================================================
  // §11 MessageService
  // ============================================================
  class MessageService {
    #app;
    constructor(app) { this.#app = app; }
    async build(username) {
      const c = this.#app.config.data;
      const streak = this.#app.getStreak(username);
      // 优先使用从抖音读取的天数，未识别到时使用手动设置的默认天数
      let days;
      if (streak.days > 0) {
        days = streak.days;
      } else {
        days = c.fireDays || 1;
      }
      let msg;
      if (streak.reignite) {
        // 重燃状态：使用重燃消息模板
        msg = (c.reigniteMessage || Config.MSG.reignite).replace(/^[\s\u3000\uFEFF\xA0]+/, '');
        msg = msg.replace(/\[重燃进度\]/g, `${streak.reignite.current}/${streak.reignite.total}`);
        msg = msg.replace(/\[重燃当前\]/g, String(streak.reignite.current));
        msg = msg.replace(/\[重燃总数\]/g, String(streak.reignite.total));
      } else if (streak.expiring) {
        // 即将消失状态：使用即将消失消息模板
        msg = (c.expiringMessage || Config.MSG.expiring).replace(/^[\s\u3000\uFEFF\xA0]+/, '');
        msg = msg.replace(/\[剩余天数\]/g, String(streak.expiring.remaining));
      } else {
        // 正常状态
        msg = (c.customMessage || Config.MSG.custom).replace(/^[\s\u3000\uFEFF\xA0]+/, '');
      }
      msg = msg.replace(/\[天数\]/g, String(days));
      return msg;
    }
    resetDay() {}
  }

  // ============================================================
  // §12 SenderService — 发送验证 + 超时 + 恢复
  // ============================================================
  class SenderService {
    #app; #dom; #log;
    constructor(app) { this.#app = app; this.#dom = app.dom; this.#log = app.logger; }

    async send(username) {
      // 硬超时：发送链路任何一步不回都要能返回，避免引擎卡死在 SendMessage
      const guard = new Promise(resolve => setTimeout(() => resolve({ ok: false, error: '发送超时' }), 120000));
      return Promise.race([this.#send(username), guard]);
    }

    async #send(username) {
      this.#log.info(`发送: ${username}`);
      this.#app.ui.setUserStatus(`发送中: ${username}`, null);

      // P0: 发送前最终校验对话框目标，防止把消息发给停留在窗口里的上一个人
      if (await this.#app.chatService.waitForChatTarget(username, 5000) === 'mismatch') {
        const actual = this.#app.chatService.currentChatTitle();
        this.#log.error(`对话框不是 ${username}（实际 ${actual || '(读不到)'}），取消发送`);
        return { ok: false, error: '聊天对象不匹配' };
      }

      const fd = await this.#app.chatService.readFireDaysForUser(username);
      // 无论是否识别到天数，都更新 streak 状态
      this.#app.setStreak(username, fd);
      if (fd.days > 0 || fd.reignite || fd.expiring) {
        if (fd.reignite) this.#log.info(`${username} 重燃中: ${fd.reignite.current}/${fd.reignite.total}`);
        else if (fd.expiring) this.#log.info(`${username} 火花即将消失: ${fd.expiring.remaining}天后`);
        else this.#log.info(`${username} 火花天数: ${fd.days}`);
      } else {
        this.#log.info(`${username} 未识别到火花天数，将使用默认天数`);
      }

      let msg;
      try { msg = await this.#app.messageService.build(username); } catch (e) {
        this.#log.error(`消息构建失败: ${e.message}`); msg = `${this.#app.config.data.baseMessage} | 获取失败~`;
      }
      const cleanMsg = msg.replace(/^[\s\u3000\uFEFF\xA0\n\r]+/, '').replace(/[\s\u3000\uFEFF\xA0\n\r]+$/, '');

      let editor = await this.#app.chatService.findEditor(10000);
      if (!editor) { await Utils.sleep(2000); editor = await this.#app.chatService.findEditor(5000); }
      if (!editor) return { ok: false, error: '未找到输入框' };

      const inputOk = await this.#dom.inputMsg(editor, cleanMsg);
      if (!inputOk) { await Utils.sleep(500); const retry = await this.#dom.inputMsg(editor, cleanMsg); if (!retry) return { ok: false, error: '输入失败' }; }

      // P0: 输入内容校验——编辑器里的字与期望逐字比对（忽略空白与零宽/连接符，
      // emoji 的 ZWJ(U+200D) 会被编辑器规范化，必须同时剥离否则等长也不符）；
      // 不符就彻底清空重输一次，仍不符直接取消发送，绝不把乱码发出去
      const flat = s => String(s || '').replace(/[\s\u200b-\u200f\u00a0\uFEFF]/g, '');
      const expect = flat(cleanMsg);
      await Utils.sleep(150);
      if (flat(editor.innerText) !== expect) {
        const got = flat(editor.innerText);
        this.#log.warn(`输入校验不符（期望 ${expect.length} 字，编辑器 ${got.length} 字），清空重输 · 编辑器="${got.slice(0, 40)}"`);
        await this.#dom.inputMsg(editor, cleanMsg);
        await Utils.sleep(150);
        const got2 = flat(editor.innerText);
        if (got2 !== expect) {
          this.#log.error(`输入校验仍不符（编辑器="${got2.slice(0, 40)}"），取消发送（避免发出错乱内容）`);
          try { this.#dom.inputMsg(editor, ''); } catch (_) {}
          return { ok: false, error: '输入内容校验失败' };
        }
      }

      await Utils.sleep(200);
      this.#dom.enterToSend(editor);
      this.#log.info('发送中...');

      // P0: 等待编辑器清空（Enter 发送后抖音渲染有延迟，固定等 1 秒会误报「仍有内容」），
      // 轮询最长 6 秒，每 400ms 查一次，清空即认为发送成功
      const isEditorEmpty = (ed) => {
        const text = (ed.innerText || '').replace(/[\n\r\u200b\u00a0]/g, '').trim();
        if (text.length > 0) return false;
        const html = (ed.innerHTML || '').replace(/<br\s*\/?>/gi, '').replace(/<\/?div>/gi, '').replace(/&nbsp;/gi, '').replace(/[\s\u200b\u00a0]/g, '').trim();
        return html.length === 0 || html === '<span></span>' || html === '<p></p>';
      };
      // P0: React 重渲染会替换编辑器节点——Enter 发送成功后原节点可能脱离文档，
      // 更坑的是有时旧节点仍留在文档里且保留旧文本（截图里输入框明明已清空、
      // 底部显示「发送消息」占位符，脚本却一直读旧节点判定「未清空」）。
      // 所以每次都按几何位置重新取「最下方的可见编辑器」，而不是复用旧引用
      const freshEditor = () => {
        const cur = this.#dom.bottomEditor();
        if (cur && cur !== editor) {
          this.#log.debug('已切换到当前可见的聊天输入框');
          editor = cur;
        }
        return editor;
      };

      let sent = false;
      for (let i = 0; i < 15 && !sent; i++) {
        await Utils.sleep(400);
        if (isEditorEmpty(freshEditor())) {
          sent = true;
          this.#log.success('发送成功');
        }
      }
      if (!sent) {
        // 编辑器迟迟没清空：补点发送按钮兜底（类名含 send/Send，范围限编辑器所在容器 + 全页），点完再轮询 3 秒
        this.#log.warn('Enter 后编辑器仍有内容，尝试点击发送按钮兜底');
        let sendBtn = document.querySelector('.chat-btn') ||
                      document.querySelector('[class*="sendBtn"], [class*="send-btn"], [class*="send_btn"], [class*="SendBtn"]');
        if (!sendBtn) {
          const cont = (editor.parentElement ? editor.parentElement.closest('[class*="Chat"], [class*="chat"], [class*="Input"], [class*="input"]') : null) || document;
          sendBtn = [...cont.querySelectorAll('[class*="send" i]')].find(el =>
            el !== editor && el.offsetParent !== null && !el.closest('#dfh-panel') &&
            (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button' || el.querySelector('svg, img')));
        }
        if (!sendBtn) {
          sendBtn = [...document.querySelectorAll('button, [role="button"]')].find(b => (b.textContent || '').includes('发送') && b.offsetParent !== null && !b.disabled);
        }
        if (sendBtn) {
          this.#dom.click(sendBtn);
          for (let i = 0; i < 8 && !sent; i++) {
            await Utils.sleep(400);
            if (isEditorEmpty(freshEditor())) {
              sent = true;
              this.#log.success('通过发送按钮发送成功');
            }
          }
          if (!sent) this.#log.warn('发送按钮点击后编辑器仍有内容');
        } else {
          this.#log.warn('未找到发送按钮，改用最后一条消息校验');
        }
      }
      if (!sent) {
        // 第二次 Enter 补按：编辑器仍保有完整内容说明第一次 Enter 没触发发送
        // （真发出去抖音会清空编辑器，此时几乎无双发风险）
        this.#log.warn('Enter 后编辑器仍有内容，补按一次 Enter 重试');
        try { this.#dom.enterToSend(freshEditor()); } catch (_) {}
        for (let i = 0; i < 8 && !sent; i++) {
          await Utils.sleep(400);
          if (isEditorEmpty(freshEditor())) {
            sent = true;
            this.#log.success('二次 Enter 后发送成功');
          }
        }
      }
      if (!sent) {
        // 发送确认兜底：编辑器始终未清空时以「最近几条消息里确有自己发的本条」为准
        await Utils.sleep(300);
        sent = await this.#verifyLastMessage(cleanMsg);
        if (sent) this.#log.info('编辑器未清空，但消息列表确有本条，视为发送成功');
      }
      if (!sent) {
        // 确认不了就清空输入框并如实报失败，让上层重试——绝不虚报成功漏发好友
        try { this.#dom.inputMsg(freshEditor(), ''); } catch (_) {}
        this.#log.error('发送未确认：编辑器未清空且消息列表无本条，报失败');
        return { ok: false, error: '发送未确认' };
      }

      // 异步更新火花天数和UI，不阻塞返回
      this.#app.chatService.readFireDaysForUser(username).then(nd => {
        if (nd.days > 0 || nd.reignite || nd.expiring) { this.#app.setStreak(username, nd); }
      }).catch(() => {});
      this.#app.chatService.scrollTop().catch(() => {});
      this.#app.ui.setUserStatus(`已发送: ${username}`, true);
      this.#app.ui.notify('续火消息发送成功！');
      return { ok: true };
    }

    /**
     * 校验「聊天记录里确实出现了本条消息」。
     * 之前按 [class*="message"] 取最近 3 条，抖音的类名不含这些词，取到的是别的节点，
     * 于是消息明明发出去了还判失败（截图里同一条发了 3 遍就是这里误判导致的重复发送）。
     * 现在改成：在聊天面板内按「文本命中 + 取最内层元素」定位气泡，命中即成功。
     */
    async #verifyLastMessage(expectedMsg) {
      try {
        const flat = s => String(s || '').replace(/[\s\u200b-\u200f\u00a0\uFEFF]/g, '');
        const expected = flat(expectedMsg);
        if (!expected) return true;
        for (let round = 0; round < 4; round++) {
          if (round > 0) await Utils.sleep(500);
          const ed = this.#dom.bottomEditor();
          const panel = document.querySelector('.RightPanel') ||
                        document.querySelector('[class*="RightPanel"]') ||
                        (ed && (ed.closest('[class*="Chat"]') || ed.closest('[class*="chat"]') || ed.closest('[class*="Input"]')));
          const scope = panel || document.body;
          const wide = !panel; // 退化成全页搜索时，用「气泡在右半边」再收一道，避免命中左侧会话预览
          const nodes = scope.querySelectorAll('div, p, span');
          for (const el of nodes) {
            if (el.closest('#dfh-panel') || el.closest('#dfh-reopen')) continue;
            const t = flat(el.innerText || el.textContent || '');
            if (!t || !t.includes(expected)) continue;
            // 只认最内层：父元素的文本也包含它，取最内层才是气泡本身
            let inner = false;
            for (const c of el.children) {
              if (flat(c.innerText || c.textContent || '').includes(expected)) { inner = true; break; }
            }
            if (inner) continue;
            let r = null;
            try { r = el.getBoundingClientRect(); } catch (_) { r = null; }
            if (!r || r.width < 16 || r.height < 8) continue;
            if (wide && (r.left + r.width / 2) < window.innerWidth * 0.55) continue;
            return true;
          }
        }
        this.#log.warn('聊天记录里没有确认到本条（可能渲染延迟）');
        return false;
      } catch (e) {
        this.#log.debug(`消息校验异常: ${e.message}`);
        return true; // 异常时默认成功
      }
    }

  }

  // ============================================================
  // §13 重试（指数退避）/ 回调 / 统计 / 历史
  // ============================================================
  class RetryService {
    #s; #l; #m = new Map(); #f = new Set();
    constructor(s, l) { this.#s = s; this.#l = l; const sv = this.#s.get('retryMap', {}); this.#m = new Map(Object.entries(sv)); this.#f = new Set(this.#s.get('failedToday', [])); }
    #save() { this.#s.set('retryMap', Object.fromEntries(this.#m)); this.#s.set('failedToday', [...this.#f]); }
    cnt(u) { return this.#m.get(u) || 0; }
    failed(u) { return this.#f.has(u); }
    canRetry(u, max) { return !this.#f.has(u) && this.cnt(u) < max; }
    inc(u) { this.#m.set(u, this.cnt(u) + 1); this.#save(); }
    markFail(u) { this.#f.add(u); this.#save(); this.#l.warn(`${u} 耗尽重试`); }
    reset() { this.#m.clear(); this.#f.clear(); this.#save(); }
    get failedList() { return [...this.#f]; }
    /** P2: 指数退避延迟 */
    getDelay(u) { return Math.min(30000, 2000 * Math.pow(2, this.cnt(u))); }
  }

  class CallbackService {
    #app; #log;
    constructor(app) { this.#app = app; this.#log = app.logger; }
    async notify(payload) {
      const c = this.#app.config.data; if (!c.enableCallback) return;
      try { await Utils.httpPost(`http://localhost:${c.callbackPort || 7788}/done`, { ...payload, ts: Date.now() }); this.#log.info('已通知后端'); } catch (e) { this.#log.error(`回调失败: ${e.message}`); }
    }
  }

  class StatsService {
    #s; #l; sent = []; #d = '';
    constructor(s, l) { this.#s = s; this.#l = l; this.#d = this.#s.get('statsDate', ''); const t = Utils.today(); if (this.#d !== t) { this.sent = []; this.#d = t; this.#save(); } else { this.sent = this.#s.get('sentToday', []); } }
    #save() { this.#s.set('sentToday', this.sent); this.#s.set('statsDate', this.#d); }
    mark(u) { if (!this.sent.includes(u)) { this.sent.push(u); this.#save(); } }
    isSent(u) { return this.sent.includes(u); }
    get count() { return this.sent.length; }
    rate(total) { return total ? `${Math.round((this.sent.length / total) * 100)}%` : '0%'; }
    reset() { this.sent = []; this.#d = Utils.today(); this.#save(); }
    get date() { return this.#d; }
  }

  class HistoryService {
    #s; #l; #max; #queue = []; #flushTimer = null;
    constructor(s, l, max = 300) { this.#s = s; this.#l = l; this.#max = max; }
    add(msg, level = 'INFO') {
      // P2: 批量写入 - 先缓存，2秒后统一写
      this.#queue.push({ ts: new Date().toISOString(), level, msg });
      if (!this.#flushTimer) {
        this.#flushTimer = setTimeout(() => this.#flush(), 2000);
      }
    }
    #flush() {
      this.#flushTimer = null;
      if (this.#queue.length === 0) return;
      const logs = this.#s.get('historyLogs', []);
      logs.unshift(...this.#queue);
      if (logs.length > this.#max) logs.length = this.#max;
      this.#s.set('historyLogs', logs);
      this.#queue = [];
    }
    all() { this.#flush(); return this.#s.get('historyLogs', []); }
    clear() { this.#queue = []; this.#s.set('historyLogs', []); this.#l.info('历史日志已清空'); }
    export() { const logs = this.all(); const t = logs.map(l => `${new Date(l.ts).toLocaleString()} [${l.level}] ${l.msg}`).join('\n'); Utils.download(`续火日志_${Utils.today()}.txt`, t); this.#l.info('日志已导出'); }
  }

  // ============================================================
  // §14 Scheduler — 即时检测 + 倒计时精度
  // ============================================================
  class Scheduler {
    #app; #cfg; #log;
    #autoTmr = null; #cdTmr = null; #next = null; #ready = false; #lastFireDate = null; #lastCheckAt = 0;
    constructor(app) { this.#app = app; this.#cfg = app.config; this.#log = app.logger; }
    get nextTime() { return this.#next; }
    get ready() { return this.#ready; }
    start() {
      const d = this.#cfg.data.initialDelay || 0;
      // 补发：把「上次检查时刻」归零，今天已经过去的发送时间点会在首轮检查时立刻触发。
      // 原来这里记成 Date.now()，导致打开应用时当天时间点都算「已过」，只能等到第二天，
      // 表现就是永远停在「等待中/暂停」、从不自己发送
      this.#lastCheckAt = 0;
      if (d > 0) { this.#log.info(`等待 ${d}s`); setTimeout(() => { this.#ready = true; this.#log.info('初始延迟结束'); this.#startAuto(); }, d * 1000); }
      else { this.#ready = true; this.#startAuto(); }
      this.#next = this.#calcNext(); this.#startCD(this.#next);
    }
    stop() { clearInterval(this.#autoTmr); clearInterval(this.#cdTmr); this.#autoTmr = this.#cdTmr = null; }
    refresh() { this.#next = this.#calcNext(); this.#startCD(this.#next); }
    resetFire() { this.#lastFireDate = null; }
    check() { this.#check(); }
    #startAuto() { clearInterval(this.#autoTmr); this.#autoTmr = setInterval(() => this.#check(), 15000); this.#check(); }
    #check() {
      const prevCheck = this.#lastCheckAt;
      this.#lastCheckAt = Date.now();
      // 跨天重置不受暂停/状态守卫影响：过了 12 点立即重置今日数据（已发送/失败/进度）
      const t = Utils.today();
      if (this.#app.stats.date !== t) { this.#log.info('新的一天'); this.#app.resetDay(); }
      if (!this.#ready || this.#app.paused || !this.#app.autoSendEnabled || this.#app.fsm.state !== 'Idle') return;
      // 没有目标用户时不要启动发送，避免每 15 秒空跑
      if (!this.#app.config.hasTargetUsers) return;
      if (this.#app.parsedUsers.every(u => this.#app.stats.isSent(u) || this.#app.retry.failed(u))) { this.#app.checkDone(); return; }
      // 同一天只触发一次，避免 15 秒轮询反复“发送时间到”
      if (this.#lastFireDate === t) return;
      if (this.#shouldSend(prevCheck)) { this.#lastFireDate = t; this.#log.info('发送时间到'); this.#app.startSend(); }
    }
    /**
     * 只在「本次检查跨过发送时间点」时才发送。
     * 之前在启动时若当天时间点已过会立即补发，导致一开应用就自动群发；
     * 现在昨天/更早的时间点不会被补，跨点那一瞬间才会触发。
     */
    #shouldSend(prevCheck) {
      const c = this.#cfg.data;
      const now = new Date();
      if (c.sendTimeRandom) {
        if (!this.#inRange(c.sendTimeRangeStart, c.sendTimeRangeEnd)) return false;
        const { h, m } = Utils.tp(c.sendTimeRangeStart);
        const t = new Date(now); t.setHours(h, m, 0, 0);
        return prevCheck < t.getTime();
      }
      const { h, m, s } = Utils.tp(c.sendTime);
      const t = new Date(now); t.setHours(h, m, s, 0);
      return now >= t && prevCheck < t.getTime();
    }
    #inRange(a, b) { const { h: sh, m: sm } = Utils.tp(a); const { h: eh, m: em } = Utils.tp(b); const n = new Date().getHours() * 60 + new Date().getMinutes(); const s = sh * 60 + sm, e = eh * 60 + em; return e > s ? (n >= s && n <= e) : (n >= s || n <= e); }
    #calcNext() {
      const c = this.#cfg.data; const now = new Date();
      if (c.sendTimeRandom) { const { h: sh, m: sm } = Utils.tp(c.sendTimeRangeStart); const { h: eh, m: em } = Utils.tp(c.sendTimeRangeEnd); const sM = sh * 60 + sm, eM = eh * 60 + em; let rM = eM > sM ? sM + Math.floor(Math.random() * (eM - sM)) : sM + Math.floor(Math.random() * (1440 - sM + eM)); const t = new Date(now); t.setHours(Math.floor(rM / 60) % 24, rM % 60, 0, 0); if (t <= now) t.setDate(t.getDate() + 1); return t; }
      const { h, m, s } = Utils.tp(c.sendTime); const t = new Date(now); t.setHours(h, m, s, 0); if (t <= now) t.setDate(t.getDate() + 1); return t;
    }
    #startCD(target) {
      clearInterval(this.#cdTmr);
      const fn = () => { const diff = target - new Date(); if (diff <= 0) { this.#app.ui.setCD('00:00:00'); clearInterval(this.#cdTmr); this.#check(); this.#next = this.#calcNext(); this.#startCD(this.#next); return; } const hh = Math.floor(diff / 3600000), mm = Math.floor((diff % 3600000) / 60000), ss = Math.floor((diff % 60000) / 1000); this.#app.ui.setCD(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`); }; fn(); this.#cdTmr = setInterval(fn, 1000);
    }
  }

  // ============================================================
  // §15 UI — macOS 毛玻璃 + 日夜切换
  // ============================================================
  class UI {
    #app; #panel = null; #reopen = null;
    static #dragging = false; static #dragEl = null; static #ox = 0; static #oy = 0; static #dragBound = false;

    constructor(app) { this.#app = app; }
    get #log() { return this.#app.logger; }

    create() { this.#injectCSS(); this.#mainPanel(); this.#reopenBtn(); if (this.#app.config.data.panelHidden !== false) this.hide(); this.#log.info('UI 已创建'); }
    show() { if (this.#panel) { this.#panel.style.display = ''; this.#reopen.style.display = 'none'; try { this.#app.config.update({ panelHidden: false }); } catch (_) {} } }
    hide() { if (this.#panel) { this.#panel.style.display = 'none'; this.#reopen.style.display = 'flex'; try { this.#app.config.update({ panelHidden: true }); } catch (_) {} } }

    setStatus(t, c) { const el = document.getElementById('dfh-st'); if (el) { el.textContent = t; if (c) el.style.color = c; } }
    setUserStatus(t, ok) { const el = document.getElementById('dfh-ust'); if (!el) return; el.textContent = t; el.style.color = ok === true ? '#30d158' : ok === false ? '#ff453a' : '#8e8e93'; }
    setProgress(t) { const el = document.getElementById('dfh-prog'); if (el) el.textContent = t; }
    setRetry(t) { const el = document.getElementById('dfh-rty'); if (el) el.textContent = t; }
    setFireDays(d) { const el = document.getElementById('dfh-fd'); if (el) el.textContent = d; }
    setCD(t) { const el = document.getElementById('dfh-cd'); if (el) el.textContent = t; }
    setNext(t) { const el = document.getElementById('dfh-nxt'); if (el) el.textContent = t; }
    setPauseBtn(paused) {
      const btn = document.getElementById('dfh-pb'); if (!btn) return;
      btn.innerHTML = paused ? '▶ 今日继续' : '⏸ 今日暂停';
      btn.className = paused ? 'dfh-btn dfh-btn-g' : 'dfh-btn dfh-btn-o';
      const badge = document.getElementById('dfh-pbadge'); if (badge) badge.style.display = paused ? '' : 'none';
    }
    setAutoSendBtn(enabled) {
      const btn = document.getElementById('dfh-asb'); if (!btn) return;
      btn.innerHTML = enabled ? '🔔 定时开' : '🔕 定时关';
      btn.className = enabled ? 'dfh-btn dfh-btn-b' : 'dfh-btn';
      const badge = document.getElementById('dfh-asbadge'); if (badge) badge.style.display = enabled ? 'none' : '';
    }
    addLog(e) {
      const c = document.getElementById('dfh-lg'); if (!c) return;
      const d = document.createElement('div'); d.className = 'dfh-le';
      const t = document.createElement('span'); t.className = 'dfh-lt'; t.textContent = e.time || '';
      const m = document.createElement('span'); m.className = 'dfh-lm'; m.style.color = Logger.COLORS[e.level] || '#ff9f0a'; m.textContent = e.msg || '';
      d.append(t, m); c.prepend(d); while (c.children.length > 30) c.removeChild(c.lastChild);
    }
    updateProg() { const all = this.#app.parsedUsers; const s = this.#app.stats.count; const t = all.length; this.setProgress(`${s} / ${t}`); this.setStatus(s >= t && t > 0 ? '已完成' : t > 0 ? `进行中` : '未发送', s >= t && t > 0 ? '#30d158' : '#ff453a'); }
    notify(text) { if (typeof GM_notification !== 'undefined') try { GM_notification({ title: '抖音续火助手', text, timeout: 3000 }); } catch (_) { GM_notification(text, '抖音续火助手'); } }

    #injectCSS() {
      const s = document.createElement('style');
      s.textContent = `
:root{--dfh-bg:rgba(28,28,30,0.72);--dfh-sf:rgba(44,44,46,0.55);--dfh-sf2:rgba(58,58,60,0.4);--dfh-bd:rgba(255,255,255,0.1);--dfh-t1:#f5f5f7;--dfh-t2:#a1a1a6;--dfh-t3:#636366;--dfh-ac:#0a84ff;--dfh-r:14px;--dfh-glass:blur(60px) saturate(200%);--dfh-shadow:0 8px 40px rgba(0,0,0,0.5),inset 0 0.5px 0 rgba(255,255,255,0.06);--dfh-card-bg:rgba(255,255,255,0.04);--dfh-hover:rgba(255,255,255,0.08);--dfh-log-bg:rgba(0,0,0,0.25)}
:root.dfh-light{--dfh-bg:rgba(255,255,255,0.72);--dfh-sf:rgba(245,245,247,0.6);--dfh-sf2:rgba(0,0,0,0.06);--dfh-bd:rgba(0,0,0,0.12);--dfh-t1:#111111;--dfh-t2:#555555;--dfh-t3:#777777;--dfh-ac:#007aff;--dfh-glass:blur(60px) saturate(180%);--dfh-shadow:0 8px 40px rgba(0,0,0,0.15),inset 0 0.5px 0 rgba(255,255,255,0.6);--dfh-card-bg:rgba(0,0,0,0.04);--dfh-hover:rgba(0,0,0,0.06);--dfh-log-bg:rgba(0,0,0,0.05)}
.dfh-win{position:fixed;background:var(--dfh-bg);backdrop-filter:var(--dfh-glass);-webkit-backdrop-filter:var(--dfh-glass);border:0.5px solid var(--dfh-bd);border-radius:var(--dfh-r);box-shadow:var(--dfh-shadow);z-index:9999;color:var(--dfh-t1);font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Helvetica Neue',sans-serif;overflow:hidden;user-select:none}
.dfh-hdr{padding:16px 20px 12px;cursor:move;position:relative;background:var(--dfh-card-bg)}
.dfh-tl{display:flex;align-items:center;gap:8px;margin-bottom:2px}
.dfh-tt{font-size:14px;font-weight:700;letter-spacing:-0.2px}
.dfh-st{font-size:11px;color:var(--dfh-t3);font-weight:500}
.dfh-traffic{display:flex;gap:7px;margin-bottom:10px}
.dfh-dot{width:12px;height:12px;border-radius:50%;cursor:pointer;transition:filter 0.15s}
.dfh-dot:hover{filter:brightness(1.4)}
.dfh-dot-r{background:#ff5f57}.dfh-dot-y{background:#febc2e}.dfh-dot-g{background:#28c840}
.dfh-card{background:var(--dfh-card-bg);border-radius:10px;padding:10px 12px;border:0.5px solid var(--dfh-bd)}
.dfh-grid{display:grid;gap:8px;padding:0 16px 12px}
.dfh-g2{grid-template-columns:1fr 1fr}.dfh-g3{grid-template-columns:1fr 1fr 1fr}
.dfh-lbl{font-size:10px;color:var(--dfh-t3);text-transform:uppercase;letter-spacing:0.6px;margin-bottom:4px;font-weight:500}
.dfh-val{font-size:16px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.2}
:root.dfh-light .dfh-val{color:var(--dfh-t1)}
.dfh-sep{height:0.5px;background:var(--dfh-bd);margin:4px 16px 0}
.dfh-btns{display:grid;gap:8px;padding:12px 16px}
.dfh-b3{grid-template-columns:1fr 1fr 1fr}
.dfh-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:9px 14px;border:none;border-radius:10px;font-size:12px;font-weight:600;cursor:pointer;color:var(--dfh-t1);background:var(--dfh-sf2);transition:all 0.15s;outline:none;letter-spacing:0.1px}
.dfh-btn:hover{background:var(--dfh-hover);transform:translateY(-1px)}.dfh-btn:active{transform:translateY(0)}
.dfh-btn-r{background:rgba(255,69,58,0.18);color:#ff453a}.dfh-btn-r:hover{background:rgba(255,69,58,0.3)}
.dfh-btn-g{background:rgba(48,209,88,0.18);color:#30d158}.dfh-btn-g:hover{background:rgba(48,209,88,0.3)}
.dfh-btn-o{background:rgba(255,159,10,0.18);color:#ff9f0a}.dfh-btn-o:hover{background:rgba(255,159,10,0.3)}
.dfh-btn-b{background:rgba(10,132,255,0.18);color:#0a84ff}.dfh-btn-b:hover{background:rgba(10,132,255,0.3)}
.dfh-btn-p{background:rgba(175,82,222,0.18);color:#bf5af2}.dfh-btn-p:hover{background:rgba(175,82,222,0.3)}
:root.dfh-light .dfh-btn-r{color:#c41a1a;background:rgba(255,59,48,0.12)}
:root.dfh-light .dfh-btn-g{color:#1a7d34;background:rgba(48,209,88,0.12)}
:root.dfh-light .dfh-btn-o{color:#a86000;background:rgba(255,159,10,0.12)}
:root.dfh-light .dfh-btn-b{color:#0062cc;background:rgba(10,132,255,0.12)}
:root.dfh-light .dfh-btn-p{color:#7b2fbe;background:rgba(175,82,222,0.12)}
.dfh-btn-s{padding:7px 10px;font-size:11px;flex:1 0 calc(25% - 6px);min-width:58px}
.dfh-btns-w{display:flex;flex-wrap:wrap;gap:6px;padding:0 16px 12px}
.dfh-log-w{padding:0 16px 14px}
.dfh-log-h{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
.dfh-log-t{font-size:12px;font-weight:600}.dfh-log-b{font-size:10px;color:var(--dfh-t3);background:var(--dfh-sf2);padding:2px 8px;border-radius:10px}
.dfh-log{height:120px;overflow-y:auto;background:var(--dfh-log-bg);border-radius:10px;padding:8px 10px;font-size:11px;line-height:1.7}
.dfh-log::-webkit-scrollbar{width:4px}.dfh-log::-webkit-scrollbar-thumb{background:var(--dfh-sf2);border-radius:2px}
.dfh-le{display:flex;gap:8px;padding:1px 0}.dfh-lt{color:var(--dfh-t3);white-space:nowrap;font-variant-numeric:tabular-nums;min-width:62px}.dfh-lm{flex:1;word-break:break-all}
:root.dfh-light .dfh-lm{color:var(--dfh-t1)}
:root.dfh-light .dfh-lt{color:var(--dfh-t3)}
:root.dfh-light .dfh-st{color:var(--dfh-t3)}
:root.dfh-light .dfh-tt{color:var(--dfh-t1)}
.dfh-ov{position:fixed;background:var(--dfh-bg);backdrop-filter:var(--dfh-glass);-webkit-backdrop-filter:var(--dfh-glass);border:0.5px solid var(--dfh-bd);border-radius:var(--dfh-r);box-shadow:0 24px 80px rgba(0,0,0,0.35),inset 0 0.5px 0 rgba(255,255,255,0.06);z-index:10000;overflow:hidden;display:flex;flex-direction:column}
.dfh-ov-h{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:0.5px solid var(--dfh-bd);cursor:move;flex-shrink:0;background:var(--dfh-card-bg)}
.dfh-ov-t{font-size:14px;font-weight:700;letter-spacing:-0.2px}
.dfh-ov-close{width:22px;height:22px;border-radius:50%;border:none;background:var(--dfh-sf2);color:var(--dfh-t2);cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:13px;transition:all 0.15s;margin-left:auto}
.dfh-ov-close:hover{background:rgba(255,255,255,0.15);color:var(--dfh-t1)}
.dfh-ov-body{flex:1;overflow-y:auto;padding:14px 18px}
.dfh-ov-foot{padding:12px 18px;border-top:0.5px solid var(--dfh-bd);flex-shrink:0;background:var(--dfh-card-bg)}
.dfh-inp{width:100%;padding:8px 12px;background:var(--dfh-sf);border:0.5px solid var(--dfh-bd);border-radius:8px;color:var(--dfh-t1);font-size:13px;box-sizing:border-box;outline:none;transition:border-color 0.15s;font-family:inherit}
.dfh-inp:focus{border-color:var(--dfh-ac)}
.dfh-ta{resize:vertical;min-height:56px;font-family:inherit}
.dfh-lab{display:block;font-size:11px;color:var(--dfh-t3);margin-bottom:5px;font-weight:500;letter-spacing:0.3px}
.dfh-chk{display:flex;align-items:center;gap:8px;cursor:pointer;color:var(--dfh-t1);font-size:12px;margin-bottom:8px}
.dfh-chk input{accent-color:var(--dfh-ac)}
.dfh-sec{background:var(--dfh-card-bg);border-radius:10px;padding:14px;margin-bottom:10px;border:0.5px solid var(--dfh-bd)}
.dfh-sec h4{font-size:13px;font-weight:700;color:var(--dfh-t1);margin:0 0 10px;letter-spacing:-0.1px}
.dfh-nav{width:140px;background:var(--dfh-card-bg);padding:8px 0;border-right:0.5px solid var(--dfh-bd);flex-shrink:0}
.dfh-ni{padding:8px 14px;color:var(--dfh-t3);cursor:pointer;font-size:12px;transition:all 0.15s;border-left:2px solid transparent}
.dfh-ni:hover{color:var(--dfh-t1);background:var(--dfh-hover)}
.dfh-ni.ac{color:var(--dfh-t1);background:rgba(10,132,255,0.1);border-left-color:var(--dfh-ac);font-weight:600}
.dfh-crow{padding:9px 14px;border-bottom:0.5px solid var(--dfh-bd);transition:background 0.1s}
.dfh-crow:hover{background:var(--dfh-hover)}
.dfh-crow label{display:flex;align-items:center;gap:10px;cursor:pointer;width:100%;color:var(--dfh-t1);font-size:12px;font-weight:400}
.dfh-crow input[type="checkbox"]{width:16px;height:16px;accent-color:var(--dfh-ac);cursor:pointer;flex-shrink:0}
#dfh-reopen{position:fixed;bottom:96px;right:14px;width:34px;height:34px;opacity:0.85;background:var(--dfh-bg);backdrop-filter:var(--dfh-glass);-webkit-backdrop-filter:var(--dfh-glass);border:0.5px solid var(--dfh-bd);border-radius:50%;color:var(--dfh-t1);display:none;justify-content:center;align-items:center;cursor:pointer;z-index:9998;font-size:14px;box-shadow:var(--dfh-shadow);transition:all 0.2s}
#dfh-reopen:hover{transform:scale(1.1)}
.dfh-ld{font-size:10px;color:#ff9f0a;padding:2px 8px;background:rgba(255,159,10,0.12);border-radius:10px;animation:dfh-p 1.5s infinite}
@keyframes dfh-p{0%,100%{opacity:1}50%{opacity:0.4}}
.dfh-badge{font-size:10px;padding:2px 8px;border-radius:10px;font-weight:500}
.dfh-badge-o{color:#ff9f0a;background:rgba(255,159,10,0.12)}
:root.dfh-light .dfh-badge-o{color:#c77c00;background:rgba(255,159,10,0.1)}
`;
      document.head.appendChild(s);
    }

    #mainPanel() {
      const old = document.getElementById('dfh-panel'); if (old) old.remove();
      const c = this.#app.config.data;
      const p = document.createElement('div');
      p.id = 'dfh-panel'; p.className = 'dfh-win';
      p.style.width = '380px';
      const savedTop = c.panelTop, savedLeft = c.panelLeft;
      const panelW = 380, panelH = 600, margin = 20;
      if (savedTop != null && savedLeft != null) {
        const maxLeft = window.innerWidth - panelW - margin;
        const maxTop = window.innerHeight - 100;
        p.style.top = Math.max(margin, Math.min(savedTop, maxTop)) + 'px';
        p.style.left = Math.max(margin, Math.min(savedLeft, maxLeft)) + 'px';
      } else {
        p.style.top = margin + 'px';
        p.style.left = (window.innerWidth - panelW - margin) + 'px';
      }
      p.innerHTML = `
<div class="dfh-hdr" data-drag="1">
  <div class="dfh-traffic"><div class="dfh-dot dfh-dot-r" data-minimize="1" title="最小化"></div><div class="dfh-dot dfh-dot-y" data-minimize="1" title="最小化"></div><div class="dfh-dot dfh-dot-g" data-minimize="1" title="最小化"></div></div>
  <div class="dfh-tl"><span class="dfh-tt">续火花助手</span><span class="dfh-badge dfh-badge-o" id="dfh-pbadge" style="display:none">今日暂停</span><span class="dfh-badge" id="dfh-asbadge" style="display:none;background:rgba(10,132,255,0.12);color:#0a84ff">定时关</span><button id="dfh-theme" style="margin-left:auto;background:var(--dfh-sf2);border:none;width:28px;height:28px;border-radius:50%;cursor:pointer;color:var(--dfh-t1);font-size:14px;display:flex;align-items:center;justify-content:center;transition:all 0.2s" title="切换主题">🌙</button></div>
  <div class="dfh-st">V4 · DouyinFireHelper</div>
</div>
<div class="dfh-sep"></div>
<div id="dfh-update-slot"></div>
<div class="dfh-grid dfh-g2" style="padding-top:12px">
  <div class="dfh-card"><div class="dfh-lbl">今日状态</div><div id="dfh-st" class="dfh-val" style="color:#30d158">未发送</div></div>
  <div class="dfh-card"><div class="dfh-lbl">用户状态</div><div id="dfh-ust" class="dfh-val" style="color:#8e8e93">未启用</div></div>
  <div class="dfh-card"><div class="dfh-lbl">发送进度</div><div id="dfh-prog" class="dfh-val" style="color:#ff453a">0 / 0</div></div>
  <div class="dfh-card"><div class="dfh-lbl">重试</div><div id="dfh-rty" class="dfh-val">0/${c.maxRetryCount}</div></div>
</div>
<div class="dfh-sep"></div>
<div class="dfh-grid dfh-g3" style="padding-top:10px">
  <div class="dfh-card"><div class="dfh-lbl">下次</div><div id="dfh-nxt" class="dfh-val" style="font-size:11px">--</div></div>
  <div class="dfh-card"><div class="dfh-lbl">倒计时</div><div id="dfh-cd" class="dfh-val" style="color:#ff453a;font-size:14px">--:--:--</div></div>
  <div class="dfh-card"><div class="dfh-lbl">火花</div><div id="dfh-fd" class="dfh-val" style="color:#30d158">${c.fireDays}</div></div>
</div>
<div class="dfh-sep"></div>
<div class="dfh-btns" style="grid-template-columns:1fr 1fr 1fr">
  <button id="dfh-pb" class="dfh-btn dfh-btn-o">⏸ 今日暂停</button>
  <button id="dfh-asb" class="dfh-btn dfh-btn-b">🔔 定时开</button>
  <button id="dfh-rst" class="dfh-btn dfh-btn-p">🔄 重置</button>
</div>
<div class="dfh-btns-w">
  <button id="dfh-cfg" class="dfh-btn dfh-btn-s">⚙ 设置</button>
  <button id="dfh-his" class="dfh-btn dfh-btn-s">📋 日志</button>
  <button id="dfh-usr" class="dfh-btn dfh-btn-s">👥 用户</button>
  <button id="dfh-day" class="dfh-btn dfh-btn-s" title="手动设置火花天数，用于消息模板中的[天数]占位符">📅 天数</button>
</div>
<div class="dfh-sep"></div>
<div class="dfh-log-w">
  <div class="dfh-log-h"><span class="dfh-log-t">操作日志</span><span class="dfh-log-b">实时</span></div>
  <div id="dfh-lg" class="dfh-log"><div class="dfh-le"><span class="dfh-lt">${new Date().toLocaleTimeString()}</span><span class="dfh-lm" style="color:#30d158">系统已就绪</span></div></div>
</div>`;
      document.body.appendChild(p);
      this.#panel = p;
      p.querySelector('#dfh-pb').onclick = () => this.#app.togglePause();
      p.querySelector('#dfh-asb').onclick = () => this.#app.toggleAutoSend();
      p.querySelector('#dfh-rst').onclick = () => { this.#app.stats.reset(); this.#app.retry.reset(); this.#app.messageService.resetDay(); this.updateProg(); this.#log.info('记录已重置'); };
      p.querySelector('#dfh-cfg').onclick = () => this.#settings();
      p.querySelector('#dfh-his').onclick = () => this.#history();
      p.querySelector('#dfh-usr').onclick = () => this.#userSelect();
      p.querySelector('#dfh-day').onclick = () => this.#modDays();
      const themeBtn = p.querySelector('#dfh-theme');
      const applyTheme = (theme) => { if (theme === 'light') { document.documentElement.classList.add('dfh-light'); themeBtn.textContent = '☀️'; } else { document.documentElement.classList.remove('dfh-light'); themeBtn.textContent = '🌙'; } this.#app.config.update({ theme }); };
      themeBtn.onclick = () => applyTheme(this.#app.config.data.theme === 'light' ? 'dark' : 'light');
      applyTheme(this.#app.config.data.theme || 'dark');
      p.querySelectorAll('[data-minimize]').forEach(el => el.onclick = () => this.hide());
      UI.#initDrag();
    }

    #reopenBtn() {
      const old = document.getElementById('dfh-reopen'); if (old) old.remove();
      const b = document.createElement('div'); b.id = 'dfh-reopen'; b.textContent = '🔥'; b.title = '打开续火助手';
      b.onclick = () => this.show(); document.body.appendChild(b); this.#reopen = b;
      // 让缩小图标可以拖拽
      let dragging = false, ox = 0, oy = 0;
      b.addEventListener('mousedown', e => {
        dragging = true;
        const r = b.getBoundingClientRect();
        ox = e.clientX - r.left; oy = e.clientY - r.top;
        b.style.transition = 'none';
        document.body.style.userSelect = 'none';
        e.preventDefault();
      });
      document.addEventListener('mousemove', e => {
        if (!dragging) return;
        const x = Math.max(0, Math.min(e.clientX - ox, window.innerWidth - b.offsetWidth));
        const y = Math.max(0, Math.min(e.clientY - oy, window.innerHeight - b.offsetHeight));
        b.style.left = x + 'px'; b.style.top = y + 'px'; b.style.right = 'auto';
      });
      document.addEventListener('mouseup', () => {
        if (!dragging) return;
        dragging = false;
        b.style.transition = '';
        document.body.style.userSelect = '';
      });
    }

    static #initDrag() {
      if (UI.#dragBound) return;
      UI.#dragBound = true;
      document.addEventListener('mousedown', e => {
        const hdr = e.target.closest('[data-drag], .dfh-ov-h');
        if (!hdr || e.target.closest('button, .dfh-dot, input, select, textarea')) return;
        const win = hdr.closest('.dfh-win, .dfh-ov');
        if (!win) return;
        UI.#dragging = true; UI.#dragEl = win;
        const r = win.getBoundingClientRect(); UI.#ox = e.clientX - r.left; UI.#oy = e.clientY - r.top;
        win.style.transition = 'none'; document.body.style.userSelect = 'none'; e.preventDefault();
      }, true);
      document.addEventListener('mousemove', e => {
        if (!UI.#dragging || !UI.#dragEl) return;
        const x = Math.max(0, Math.min(e.clientX - UI.#ox, window.innerWidth - UI.#dragEl.offsetWidth));
        const y = Math.max(0, Math.min(e.clientY - UI.#oy, window.innerHeight - UI.#dragEl.offsetHeight));
        UI.#dragEl.style.left = x + 'px'; UI.#dragEl.style.top = y + 'px'; UI.#dragEl.style.right = 'auto'; UI.#dragEl.style.transform = 'none';
      }, true);
      document.addEventListener('mouseup', () => {
        if (!UI.#dragging) return; UI.#dragging = false;
        if (UI.#dragEl) { UI.#dragEl.style.transition = ''; const r = UI.#dragEl.getBoundingClientRect(); if (UI.#dragEl.id === 'dfh-panel') { const app = window.__DFH_APP; if (app) app.config.update({ panelTop: Math.round(r.top), panelLeft: Math.round(r.left) }); } }
        UI.#dragEl = null; document.body.style.userSelect = '';
      }, true);
    }

    #settings() {
      const old = document.getElementById('dfh-cfg-p'); if (old) { old.remove(); return; }
      const c = this.#app.config.data;
      const p = document.createElement('div'); p.id = 'dfh-cfg-p'; p.className = 'dfh-ov';
      p.style.cssText = 'top:50%;left:50%;width:600px;height:500px;transform:translate(-50%,-50%)';
      p.innerHTML = `
<div class="dfh-ov-h" data-drag="1"><div class="dfh-traffic" style="margin:0"><div class="dfh-dot dfh-dot-r" data-close="1"></div></div><span class="dfh-ov-t">设置</span><button class="dfh-ov-close" data-close="1">×</button></div>
<div style="display:flex;flex:1;overflow:hidden"><div class="dfh-nav"><div class="dfh-ni ac" data-tab="basic">📅 基本</div><div class="dfh-ni" data-tab="msg">💬 消息</div><div class="dfh-ni" data-tab="usr">👥 用户</div><div class="dfh-ni" data-tab="adv">⚡ 高级</div></div>
<div class="dfh-ov-body" style="flex:1">
<div class="dfh-tab" data-tab="basic"><div class="dfh-sec"><h4>🕒 发送时间</h4><label class="dfh-chk"><input type="checkbox" id="dfh-x-tr" ${c.sendTimeRandom?'checked':''}> 随机时间</label><div id="dfh-x-ft" style="${c.sendTimeRandom?'display:none':''}"><label class="dfh-lab">时间 (HH:mm:ss)</label><input class="dfh-inp" id="dfh-x-t" value="${c.sendTime}"></div><div id="dfh-x-rt" style="${c.sendTimeRandom?'':'display:none'}"><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div><label class="dfh-lab">开始</label><input class="dfh-inp" id="dfh-x-ts" value="${c.sendTimeRangeStart}"></div><div><label class="dfh-lab">结束</label><input class="dfh-inp" id="dfh-x-te" value="${c.sendTimeRangeEnd}"></div></div></div></div><div class="dfh-sec"><h4>⏱ 启动</h4><label class="dfh-lab">加载等待秒数</label><input class="dfh-inp" type="number" id="dfh-x-dl" min="0" max="300" value="${c.initialDelay}"></div><div class="dfh-sec"><h4>🔄 重试</h4><label class="dfh-lab">每用户最大重试</label><input class="dfh-inp" type="number" id="dfh-x-rc" min="1" max="20" value="${c.maxRetryCount}"></div><div class="dfh-sec"><h4>🔗 后端回调</h4><label class="dfh-chk"><input type="checkbox" id="dfh-x-cb" ${c.enableCallback?'checked':''}> 启用</label><label class="dfh-lab">端口</label><input class="dfh-inp" type="number" id="dfh-x-cp" value="${c.callbackPort}"></div></div>
<div class="dfh-tab" data-tab="msg" style="display:none"><div class="dfh-sec"><h4>📝 自定义消息</h4><textarea class="dfh-inp dfh-ta" id="dfh-x-msg" rows="4" placeholder="输入自定义消息内容">${c.customMessage || Config.MSG.custom}</textarea><div style="color:var(--dfh-t3);font-size:11px;margin-top:8px;line-height:1.6"><b>可用占位符：</b><br><code style="background:var(--dfh-sf2);padding:2px 6px;border-radius:4px">[天数]</code> — 火花持续天数（按用户自动匹配）</div></div><div class="dfh-sec"><h4>🔥 重燃好友消息</h4><textarea class="dfh-inp dfh-ta" id="dfh-x-rmsg" rows="3" placeholder="重燃状态下的自定义消息">${c.reigniteMessage || Config.MSG.reignite}</textarea><div style="color:var(--dfh-t3);font-size:11px;margin-top:8px;line-height:1.6"><b>可用占位符：</b><br><code style="background:var(--dfh-sf2);padding:2px 6px;border-radius:4px">[重燃进度]</code> — 重燃进度（如 1/3）<br><code style="background:var(--dfh-sf2);padding:2px 6px;border-radius:4px">[重燃当前]</code> — 当前次数<br><code style="background:var(--dfh-sf2);padding:2px 6px;border-radius:4px">[重燃总数]</code> — 总次数<br><code style="background:var(--dfh-sf2);padding:2px 6px;border-radius:4px">[天数]</code> — 火花天数</div></div><div class="dfh-sec"><h4>⚠️ 火花即将消失消息</h4><textarea class="dfh-inp dfh-ta" id="dfh-x-emsg" rows="3" placeholder="火花即将消失时的自定义消息">${c.expiringMessage || Config.MSG.expiring}</textarea><div style="color:var(--dfh-t3);font-size:11px;margin-top:8px;line-height:1.6"><b>可用占位符：</b><br><code style="background:var(--dfh-sf2);padding:2px 6px;border-radius:4px">[剩余天数]</code> — 火花剩余天数<br><code style="background:var(--dfh-sf2);padding:2px 6px;border-radius:4px">[天数]</code> — 火花天数</div></div></div>
<div class="dfh-tab" data-tab="usr" style="display:none"><div class="dfh-sec"><h4>👥 目标用户</h4><label class="dfh-lab">用户名 (一行一个)</label><textarea class="dfh-inp dfh-ta" id="dfh-x-usr" rows="6" placeholder="每行一个用户名">${c.targetUsernames}</textarea><div style="margin-top:12px"><label class="dfh-lab">发送模式</label><div style="display:flex;gap:16px"><label class="dfh-chk"><input type="radio" name="dfh-mm" value="sequential" ${c.multiUserMode==='sequential'?'checked':''}> 顺序</label><label class="dfh-chk"><input type="radio" name="dfh-mm" value="random" ${c.multiUserMode==='random'?'checked':''}> 随机</label></div></div></div></div>
<div class="dfh-tab" data-tab="adv" style="display:none"><div class="dfh-sec"><h4>⚡ 性能</h4><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div><label class="dfh-lab">搜索超时(ms)</label><input class="dfh-inp" type="number" id="dfh-x-sto" value="${c.userSearchTimeout}"></div><div><label class="dfh-lab">最大日志数</label><input class="dfh-inp" type="number" id="dfh-x-ml" value="${c.maxHistoryLogs}"></div></div></div><div class="dfh-sec"><h4>🔄 更新</h4><div style="display:flex;gap:8px;align-items:center"><button class="dfh-btn dfh-btn-s" id="dfh-upd-chk" style="flex:1">检查更新</button></div><div id="dfh-upd-msg" style="color:var(--dfh-t3);font-size:11px;margin-top:8px;line-height:1.5">仅读取公开的版本清单文件，不上传任何本地数据、不携带 Cookie</div></div><div class="dfh-sec"><h4>⚠️ 危险操作</h4><button id="dfh-rstall" class="dfh-btn dfh-btn-r" style="width:100%;padding:10px">🔧 重置所有配置</button><div style="color:var(--dfh-t3);font-size:11px;margin-top:8px">重置后将清除所有设置并刷新页面</div></div></div>
</div></div>
<div class="dfh-ov-foot"><button id="dfh-save" class="dfh-btn dfh-btn-b" style="width:100%;padding:10px;font-size:13px">💾 保存设置</button></div>`;
      document.body.appendChild(p);
      p.querySelectorAll('[data-close]').forEach(el => el.onclick = () => p.remove());
      const navs = p.querySelectorAll('.dfh-ni'), tabs = p.querySelectorAll('.dfh-tab');
      navs.forEach(n => n.onclick = () => { navs.forEach(x => x.classList.remove('ac')); n.classList.add('ac'); tabs.forEach(t => t.style.display = t.dataset.tab === n.dataset.tab ? '' : 'none'); });
      p.querySelector('#dfh-x-tr').onchange = e => { p.querySelector('#dfh-x-ft').style.display = e.target.checked ? 'none' : ''; p.querySelector('#dfh-x-rt').style.display = e.target.checked ? '' : 'none'; };
      p.querySelector('#dfh-save').onclick = () => {
        const v = s => p.querySelector(s)?.value ?? '';
        const ck = s => p.querySelector(s)?.checked ?? false;
        const rd = n => p.querySelector(`input[name="${n}"]:checked`)?.value ?? '';
        const timeRe = /^([0-1]?\d|2[0-3]):[0-5]\d:[0-5]\d$/;
        const isR = ck('#dfh-x-tr');
        if (!isR && !timeRe.test(v('#dfh-x-t'))) { this.#log.error('时间格式错误'); return; }
        if (isR && (!timeRe.test(v('#dfh-x-ts')) || !timeRe.test(v('#dfh-x-te')))) { this.#log.error('时间范围错误'); return; }
        this.#app.config.update({ sendTimeRandom: isR, sendTime: v('#dfh-x-t'), sendTimeRangeStart: v('#dfh-x-ts'), sendTimeRangeEnd: v('#dfh-x-te'), initialDelay: parseInt(v('#dfh-x-dl'), 10) || 0, maxRetryCount: Math.max(1, Math.min(20, parseInt(v('#dfh-x-rc'), 10) || 3)), enableCallback: ck('#dfh-x-cb'), callbackPort: parseInt(v('#dfh-x-cp'), 10) || 7788, customMessage: v('#dfh-x-msg') || '续火 | 火花已续 [天数] 天', reigniteMessage: v('#dfh-x-rmsg') || '续火 | 重燃中 [重燃进度]', expiringMessage: v('#dfh-x-emsg') || '续火 | 火花即将消失 [剩余天数]', targetUsernames: v('#dfh-x-usr'), multiUserMode: rd('dfh-mm') || 'sequential', userSearchTimeout: parseInt(v('#dfh-x-sto'), 10) || 15000, maxHistoryLogs: parseInt(v('#dfh-x-ml'), 10) || 300 });
        this.#app.parseUsers(); this.#app.scheduler.refresh(); p.remove(); this.#log.success('设置已保存');
      };
      p.querySelector('#dfh-rstall').onclick = () => { if (confirm('确定重置所有配置？\n\n这将清除所有设置并刷新页面。')) { this.#app.storage.clear(); location.reload(); } };
      const updBtn = p.querySelector('#dfh-upd-chk');
      if (updBtn) updBtn.onclick = async () => {
        const msg = p.querySelector('#dfh-upd-msg');
        updBtn.disabled = true;
        if (msg) { msg.style.color = 'var(--dfh-t3)'; msg.textContent = '检查中…'; }
        const r = await UpdateService.manualCheck();
        updBtn.disabled = false;
        if (msg) { msg.style.color = r.color; msg.textContent = r.text; }
        if (r.ok && r.isNewer) UpdateService.showBanner(r);
      };
    }

    #history() {
      const old = document.getElementById('dfh-his-p'); if (old) { old.remove(); return; }
      const logs = this.#app.hist.all();
      const p = document.createElement('div'); p.id = 'dfh-his-p'; p.className = 'dfh-ov';
      p.style.cssText = 'top:50%;left:50%;width:580px;height:480px;transform:translate(-50%,-50%)';
      p.innerHTML = `
<div class="dfh-ov-h" data-drag="1"><div class="dfh-traffic" style="margin:0"><div class="dfh-dot dfh-dot-r" data-close="1"></div></div><span class="dfh-ov-t">历史日志 <span style="color:var(--dfh-t3);font-weight:400">(${logs.length})</span></span><button class="dfh-ov-close" data-close="1">×</button></div>
<div class="dfh-ov-body">${logs.length === 0 ? '<div style="text-align:center;color:var(--dfh-t3);padding:60px"><div style="font-size:32px;margin-bottom:10px">📝</div>暂无日志</div>' : logs.map(l => `<div style="padding:7px 0;border-bottom:0.5px solid var(--dfh-bd)"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px"><span style="font-size:10px;color:var(--dfh-t3)">${new Date(l.ts).toLocaleString()}</span><span style="padding:2px 7px;border-radius:8px;font-size:9px;font-weight:600;background:${l.level==='SUCCESS'?'rgba(48,209,88,0.12)':l.level==='ERROR'?'rgba(255,69,58,0.12)':'rgba(255,159,10,0.12)'};color:${Logger.COLORS[l.level]||'#ff9f0a'}">${Utils.esc(String(l.level || ''))}</span></div><div style="font-size:12px;color:var(--dfh-t1);line-height:1.4">${Utils.esc(String(l.msg || ''))}</div></div>`).join('')}</div>
<div class="dfh-ov-foot" style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><button class="dfh-btn dfh-btn-g" id="dfh-hexp">📤 导出</button><button class="dfh-btn dfh-btn-r" id="dfh-hclr">🗑 清空</button></div>`;
      document.body.appendChild(p);
      p.querySelectorAll('[data-close]').forEach(el => el.onclick = () => p.remove());
      p.querySelector('#dfh-hexp').onclick = () => this.#app.hist.export();
      p.querySelector('#dfh-hclr').onclick = () => { this.#app.hist.clear(); p.remove(); };
    }

    #userSelect() {
      const old = document.getElementById('dfh-usr-p'); if (old) { old.remove(); return; }
      const curTargets = this.#app.config.data.targetUsernames.split('\n').map(u => u.trim()).filter(Boolean);
      const p = document.createElement('div'); p.id = 'dfh-usr-p'; p.className = 'dfh-ov';
      p.style.cssText = 'top:50%;left:50%;width:420px;max-height:75vh;transform:translate(-50%,-50%)';
      p.innerHTML = `
<div class="dfh-ov-h" data-drag="1"><div class="dfh-traffic" style="margin:0"><div class="dfh-dot dfh-dot-r" data-close="1"></div></div><span class="dfh-ov-t">选择用户 <span id="dfh-uc" style="color:var(--dfh-t3);font-weight:400">(加载中…)</span></span><span id="dfh-ulb" class="dfh-ld">扫描中…</span></div>
<div style="padding:8px 18px;display:flex;gap:8px;border-bottom:0.5px solid var(--dfh-bd);align-items:center"><button class="dfh-btn dfh-btn-s dfh-btn-b" id="dfh-ua">全选</button><button class="dfh-btn dfh-btn-s" id="dfh-ud">取消全选</button><button class="dfh-btn dfh-btn-s dfh-btn-o" id="dfh-urescan">🔄 重新扫描</button><span id="dfh-usel" style="margin-left:auto;font-size:11px;color:var(--dfh-ac);font-weight:600">已选：0</span></div>
<div id="dfh-ul" class="dfh-ov-body" style="max-height:240px;padding:0 4px"></div>
<div style="padding:8px 18px;border-top:0.5px solid var(--dfh-bd)"><div style="display:flex;gap:8px;align-items:center"><input class="dfh-inp" id="dfh-umanual" placeholder="手动输入用户名，回车添加" style="flex:1"><button class="dfh-btn dfh-btn-s dfh-btn-g" id="dfh-uadd">添加</button></div></div>
<div class="dfh-ov-foot" style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><button class="dfh-btn dfh-btn-g" id="dfh-uok">✅ 确认</button><button class="dfh-btn dfh-btn-r" id="dfh-uno">❌ 取消</button></div>`;
      document.body.appendChild(p);

      const listEl = p.querySelector('#dfh-ul');
      const countEl = p.querySelector('#dfh-uc');
      const badgeEl = p.querySelector('#dfh-ulb');
      const manualInp = p.querySelector('#dfh-umanual');
      const selCountEl = p.querySelector('#dfh-usel');
      let total = 0;
      const seen = new Set();

      const ITEM_SEL = '[class*="item-header-name-"], .conversationConversationItemtitle';
      const NO_MORE = '[class*="no-more-tip-"]';

      const append = names => {
        if (!names || !names.length) return;
        const frag = document.createDocumentFragment();
        names.forEach(name => { name = name.trim(); if (!name) return; const row = document.createElement('div'); row.className = 'dfh-crow'; const safe = Utils.esc(name); row.innerHTML = `<label><input type="checkbox" class="dfh-ucb" value="${safe}" ${curTargets.includes(name) ? 'checked' : ''}>${safe}</label>`; frag.appendChild(row); total++; });
        listEl.appendChild(frag);
        if (countEl) countEl.textContent = `(${total})`;
      };

      const scanNew = () => { const fresh = []; document.querySelectorAll(ITEM_SEL).forEach(el => { const text = el.textContent.trim(); if (text && !seen.has(text)) { seen.add(text); fresh.push(text); } }); return fresh; };
      const findContainer = () => { const sample = document.querySelector(ITEM_SEL); if (!sample) return null; let el = sample.parentElement; while (el && el !== document.body) { const s = window.getComputedStyle(el); if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 10) return el; el = el.parentElement; } return null; };
      const updateSelCount = () => { const checked = listEl.querySelectorAll('.dfh-ucb:checked').length; if (selCountEl) selCountEl.textContent = `已选：${checked}`; };

      const doScan = () => {
        listEl.innerHTML = ''; seen.clear(); total = 0;
        const initial = scanNew(); if (initial.length) append(initial);
        const container = findContainer();
        if (!container) {
          const apiU = this.#app.chatUsers; if (apiU.length) append(apiU.filter(n => !seen.has(n)));
          if (total === 0 && curTargets.length) append(curTargets);
          if (total === 0) listEl.innerHTML = '<div style="text-align:center;color:var(--dfh-t3);padding:30px;font-size:12px">未检测到用户<br><br>请使用下方手动输入框添加<br>或先浏览聊天列表后再点"重新扫描"</div>';
          if (badgeEl) badgeEl.remove();
          updateSelCount(); return;
        }
        const origScrollTop = container.scrollTop; let lastScrollTop = -1, stuckCount = 0;
        const step = () => {
          if (!document.body.contains(p)) { container.scrollTop = origScrollTop; return; }
          const fresh = scanNew(); if (fresh.length) append(fresh);
          if (document.querySelector(NO_MORE)) { const last = scanNew(); if (last.length) append(last); container.scrollTop = origScrollTop; if (badgeEl) badgeEl.remove(); const apiU = this.#app.chatUsers; if (apiU.length) append(apiU.filter(n => !seen.has(n))); updateSelCount(); return; }
          container.scrollTop += 500;
          if (container.scrollTop === lastScrollTop) { if (++stuckCount >= 4) { container.scrollTop = origScrollTop; if (badgeEl) badgeEl.remove(); const apiU = this.#app.chatUsers; if (apiU.length) append(apiU.filter(n => !seen.has(n))); if (total === 0 && curTargets.length) append(curTargets); updateSelCount(); return; } } else stuckCount = 0;
          lastScrollTop = container.scrollTop; setTimeout(step, 350);
        };
        setTimeout(step, 100);
      };

      doScan();
      const addManual = () => { const val = manualInp.value.trim(); if (!val) return; val.split(/[,，\n]/).forEach(n => { n = n.trim(); if (n) append([n]); }); manualInp.value = ''; updateSelCount(); };
      manualInp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addManual(); } });
      p.querySelector('#dfh-uadd').onclick = addManual;
      listEl.addEventListener('change', e => { if (e.target.classList.contains('dfh-ucb')) updateSelCount(); });
      p.querySelectorAll('[data-close]').forEach(el => el.onclick = () => p.remove());
      p.querySelector('#dfh-ua').onclick = () => { listEl.querySelectorAll('.dfh-ucb').forEach(cb => cb.checked = true); updateSelCount(); };
      p.querySelector('#dfh-ud').onclick = () => { listEl.querySelectorAll('.dfh-ucb').forEach(cb => cb.checked = false); updateSelCount(); };
      p.querySelector('#dfh-uno').onclick = () => p.remove();
      p.querySelector('#dfh-urescan').onclick = () => { doScan(); };
      p.querySelector('#dfh-uok').onclick = () => { const sel = [...listEl.querySelectorAll('.dfh-ucb:checked')].map(cb => cb.value); this.#app.config.update({ targetUsernames: sel.join('\n') }); this.#app.parseUsers(); this.updateProg(); this.#log.info(sel.length ? `已更新 ${sel.length} 个用户` : '已清空用户'); p.remove(); };
      updateSelCount();
    }

    #modDays() {
      const d = prompt('手动设置默认火花天数：\n\n用于消息模板中的 [天数] 占位符\n例如：消息模板 "续火 | 火花已续 [天数] 天"\n设置天数为 100，就会发送 "续火 | 火花已续 100 天"\n\n注意：\n- 脚本会优先使用从抖音自动识别的火花天数\n- 此设置仅在无法识别到用户天数时生效', this.#app.config.data.fireDays);
      if (d === null) return; const n = parseInt(d, 10);
      if (isNaN(n) || n < 0) { this.#log.error('无效数字'); return; }
      this.#app.config.update({ fireDays: n, lastFireDate: Utils.today() }); this.setFireDays(n); this.#log.success(`默认火花天数已设置为: ${n}`);
    }
  }

  // ============================================================
  // §16 App — 编排器
  // ============================================================
  class App {
    bus = new EventBus(); storage = new Storage(); logger; config; selector = new Selector(); dom;
    fsm; scheduler; searchService; chatService; messageService; senderService;
    retry; callbackService; stats; hist; ui;
    #fireMap = {}; #streakMap = new Map(); #parsed = []; #chatU = []; #paused = false; #doneNotified = false; #running = false; #starting = false; #randomQueue = []; #autoSendEnabled = true;

    constructor() {
      this.logger = new Logger(this.bus);
      this.config = new Config(this.storage, this.logger);
      this.selector.reg('chat', {
        searchInput: 'input.semi-input[placeholder="搜索"][type="text"]',
        chatBtn: 'div[class*="SearchPanelitemchat_btn"]',
        sparkStatus: 'div.commonStreaknormalText',
        chatEditor: 'div[data-slate-editor="true"][contenteditable="true"]',
        convList: '.conversationConversationListwrapper',
        userName: '[class*="item-header-name-"]',
        noMore: '[class*="no-more-tip-"]',
      });
      this.dom = new DOM(this.selector, this.logger);
      this.fsm = new FSM(this.bus, this.logger);
      this.hist = new HistoryService(this.storage, this.logger, this.config.data.maxHistoryLogs);
      this.retry = new RetryService(this.storage, this.logger);
      this.stats = new StatsService(this.storage, this.logger);
      this.scheduler = new Scheduler(this);
      this.searchService = new SearchService(this);
      this.chatService = new ChatService(this);
      this.messageService = new MessageService(this);
      this.senderService = new SenderService(this);
      this.callbackService = new CallbackService(this);
      this.ui = new UI(this);
      this.#fireMap = this.storage.get('userFireDays', {});
      // 每次引擎启动都是全新会话：不接续上一次的暂停态（修复每次打开都显示「已暂停/未启动」）
      this.#paused = false;
      this.storage.set('isPaused', false);
      this.#autoSendEnabled = this.storage.get('autoSendEnabled', true);
      this.parseUsers();
    }

    get parsedUsers() { return this.#parsed; }
    get chatUsers() { return this.#chatU; }
    get paused() { return this.#paused; }
    get autoSendEnabled() { return this.#autoSendEnabled; }
    /** 当前正在处理的好友（引擎横幅实时显示「找/发给 xx」） */
    #curUser = '';
    get currentUser() { return this.#curUser; }

    init() {
      // 幂等守卫：同一文档多次注入只初始化一次
      if (this.__inited) return;
      this.__inited = true;
      this.#blockExternalLinks();
      this.#events(); this.#interceptAPI(); this.ui.create(); this.#menu();
      if (this.stats.date !== Utils.today()) this.resetDay();
      // 重试计数是「本次会话」的概念：上次会话遗留的失败计数（可能是昨天的）
      // 会让用户一上来就「耗尽重试」直接跳过；应用重启即新一轮，清零重开
      this.retry.reset();
      this.ui.setPauseBtn(this.#paused);
      this.ui.setAutoSendBtn(this.#autoSendEnabled);
      this.ui.setFireDays(this.config.data.fireDays);
      this.ui.setRetry(`0/${this.config.data.maxRetryCount}`);
      this.ui.updateProg();
      this.scheduler.start();
      this.logger.success('续火花助手 V4 已启动');
    }

    /** 阻止页面打开 bitbrowser 等自定义协议链接 */
    #blockExternalLinks() {
      const self = this;
      const bad = href => /^[a-z][a-z0-9+.-]*:/i.test(String(href || '')) && !/^(https?:|javascript:|mailto:|data:|blob:|about:|file:|#)/i.test(String(href));
      const guard = (e, href) => {
        if (!bad(href)) return;
        e.preventDefault();
        e.stopPropagation();
        self.logger.warn(`已拦截外部链接: ${href}`);
      };
      const onEvent = e => {
        const el = e.target && e.target.closest ? e.target.closest('a[href], [data-href], [data-url], [data-link]') : null;
        if (!el) return;
        const href = el.getAttribute('href') || el.getAttribute('data-href') || el.getAttribute('data-url') || el.getAttribute('data-link');
        guard(e, href);
      };
      document.addEventListener('click', onEvent, true);
      document.addEventListener('auxclick', onEvent, true);
      document.addEventListener('submit', e => {
        const form = e.target;
        if (form && form.getAttribute) guard(e, form.getAttribute('action') || '');
      }, true);
      const origOpen = window.open;
      window.open = function (url) {
        if (bad(url)) { self.logger.warn(`已拦截外部链接: ${url}`); return null; }
        return origOpen.apply(this, arguments);
      };
      try {
        const loc = window.location;
        const origAssign = loc.assign.bind(loc);
        const origReplace = loc.replace.bind(loc);
        loc.assign = function (url) { if (bad(url)) { self.logger.warn(`已拦截外部链接: ${url}`); return; } return origAssign(url); };
        loc.replace = function (url) { if (bad(url)) { self.logger.warn(`已拦截外部链接: ${url}`); return; } return origReplace(url); };
      } catch (_) { /* ignore */ }
    }

    #events() {
      this.bus.on('log', e => { this.ui.addLog(e); this.hist.add(e.msg, e.level); });
      this.bus.on('state:change', ({ to }) => { if (to === 'Idle') this.ui.setStatus('等待中', '#8e8e93'); });
      this.bus.on('message:sent', ({ username }) => { this.stats.mark(username); this.#updFire(); this.ui.updateProg(); this.#checkDone(); });
      this.bus.on('message:failed', ({ username, error, permanent }) => {
        this.logger.error(`失败: ${username} - ${error}`);
        if (this.#paused) return;
        // P1: 永久失败（如用户不存在）直接标记，不重试
        if (permanent) {
          this.logger.warn(`${username}: ${error}，跳过重试`);
          this.retry.markFail(username);
          setTimeout(() => { if (!this.#paused) this.#next(); }, 2000);
          return;
        }
        if (this.retry.canRetry(username, this.config.data.maxRetryCount)) {
          this.retry.inc(username);
          const delay = this.retry.getDelay(username);
          this.logger.info(`重试 ${username} (${this.retry.cnt(username)}/${this.config.data.maxRetryCount}) ${delay/1000}s后`);
          setTimeout(() => { if (!this.#paused) this.#next(); }, delay);
        } else { this.retry.markFail(username); setTimeout(() => { if (!this.#paused) this.#next(); }, 2000); }
      });
      this.bus.on('all:done', payload => this.callbackService.notify(payload));
    }

    #interceptAPI() {
      const PATHS = ['/aweme/v1/creator/im/user_detail/', '/aweme/v1/im/user_detail/'];
      const isTarget = u => PATHS.some(p => String(u || '').includes(p));
      const origOpen = XMLHttpRequest.prototype.open, origSend = XMLHttpRequest.prototype.send;
      const self = this;
      XMLHttpRequest.prototype.open = function(m, u) { this._dfhUrl = u; return origOpen.apply(this, arguments); };
      XMLHttpRequest.prototype.send = function() {
        if (isTarget(this._dfhUrl)) this.addEventListener('load', function() { try { const d = JSON.parse(this.responseText); if (d?.user_list) self.#procAPI(d.user_list); } catch (_) {} });
        return origSend.apply(this, arguments);
      };
      const origFetch = window.fetch;
      window.fetch = function(input, init) {
        const url = typeof input === 'string' ? input : input?.url || '';
        const r = origFetch.apply(this, arguments);
        if (isTarget(url)) r.then(res => res.clone().json().then(d => { if (d?.user_list) self.#procAPI(d.user_list); }).catch(() => {})).catch(() => {});
        return r;
      };
    }

    #procAPI(list) {
      if (!Array.isArray(list)) return;
      let n = 0;
      for (const item of list) {
        const name = (item.user && item.user.nickname) || item.nickname || (item.user && item.user.name) || (typeof item.user === 'string' ? item.user : '');
        if (name && !this.#chatU.includes(name)) { this.#chatU.push(name); n++; }
      }
      if (n) this.logger.info(`API用户 ${this.#chatU.length} 人`);
    }

    parseUsers() {
      this.#parsed = (this.config.data.targetUsernames || '').trim().split('\n').map(u => u.trim()).filter(Boolean);
      if (this.#parsed.length) this.logger.info(`目标用户 ${this.#parsed.length} 人`);
      // P2: 随机模式 - 生成随机队列
      this.#shuffleQueue();
    }
    #shuffleQueue() {
      const arr = [...this.#parsed];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      this.#randomQueue = arr;
    }
    getNext() {
      const unsent = this.#parsed.filter(u => !this.stats.isSent(u) && !this.retry.failed(u));
      if (!unsent.length) return null;
      if (this.config.data.multiUserMode === 'random') {
        // P2: 从队列中取，取完重新洗牌
        while (this.#randomQueue.length > 0) {
          const next = this.#randomQueue.shift();
          if (unsent.includes(next)) return next;
        }
        this.#shuffleQueue();
        return unsent[0];
      }
      return unsent[0];
    }
    getUserFireDays(u) { return u && this.#fireMap[u] ? this.#fireMap[u] : this.config.data.fireDays; }
    hasUserFireDays(u) { return !!(u && this.#fireMap[u]); }
    setUserFireDays(u, d) { if (d > 0 && u) { this.#fireMap[u] = d; this.storage.set('userFireDays', this.#fireMap); } }
    getStreak(u) { return this.#streakMap.get(u) || { days: this.getUserFireDays(u), reignite: null, expiring: null }; }
    setStreak(u, streak) { 
      this.#streakMap.set(u, streak); 
      // 只有当识别到有效天数时才更新用户天数记录
      if (streak.days > 0) {
        this.setUserFireDays(u, streak.days);
        this.ui.setFireDays(this.getMaxFireDays());
      }
    }
    /** P2: 获取最大火花天数（用于UI显示） */
    getMaxFireDays() {
      const days = Object.values(this.#fireMap);
      if (days.length === 0) return this.config.data.fireDays || 0; // 没有识别到任何天数时返回默认天数
      return Math.max(...days);
    }
    #updFire() {
      // 面板优先显示已识别到的最大火花天数，未识别时回退到默认天数
      this.ui.setFireDays(this.getMaxFireDays());
    }

    togglePause() {
      this.#paused = !this.#paused; this.storage.set('isPaused', this.#paused); this.ui.setPauseBtn(this.#paused);
      const badge = document.getElementById('dfh-pbadge'); if (badge) badge.style.display = this.#paused ? '' : 'none';
      if (this.#paused) { this.logger.warn('今日已暂停'); this.fsm.forceIdle(); } else { this.logger.success('今日已恢复'); setTimeout(() => this.scheduler.check(), 500); }
    }
    toggleAutoSend() {
      this.#autoSendEnabled = !this.#autoSendEnabled; this.storage.set('autoSendEnabled', this.#autoSendEnabled); this.ui.setAutoSendBtn(this.#autoSendEnabled);
      this.logger.info(this.#autoSendEnabled ? '定时发送已开启' : '定时发送已关闭');
    }

    async startSend() {
      if (this.#starting || this.#running) { this.logger.warn('进行中'); return; }
      if (this.#paused) {
        this.#paused = false;
        this.storage.set('isPaused', false);
        this.ui.setPauseBtn(false);
        const badge = document.getElementById('dfh-pbadge'); if (badge) badge.style.display = 'none';
        this.logger.info('已暂停，自动恢复并发送');
      }
      this.#starting = true;
      try {
        // 手动发送也要等页面初始化完成，避免第一个用户因页面未就绪而失败
        if (this.scheduler && !this.scheduler.ready) {
          this.logger.info('等待页面初始化完成…');
          try {
            await Utils.waitFor(() => this.scheduler.ready, {
              timeout: (this.config.data.initialDelay || 30) * 1000 + 15000,
              interval: 300,
            });
          } catch (_) { this.logger.warn('初始化等待超时，继续执行'); }
        }
        if (this.fsm.state !== 'Idle') { this.logger.warn('进行中'); return; }
        if (!this.config.hasTargetUsers) { this.logger.warn('请先选择目标用户'); return; }
        this.#doneNotified = false;
        let unsent = this.#parsed.filter(u => !this.stats.isSent(u) && !this.retry.failed(u));
        if (!unsent.length) {
          const failed = this.#parsed.filter(u => this.retry.failed(u));
          if (failed.length) {
            this.retry.reset();
            this.logger.info(`已重置 ${failed.length} 个失败用户，重新发送`);
            unsent = this.#parsed.filter(u => !this.stats.isSent(u));
          } else {
            this.logger.info('全部已发送');
            this.#checkDone();
            return;
          }
        }
        if (!unsent.length) { this.logger.info('无待发送用户'); this.#checkDone(); return; }
        this.logger.info('开始发送...');
        if (this.fsm.can('SearchingUser')) this.fsm.go('SearchingUser');
        this.#next();
      } finally {
        this.#starting = false;
      }
    }

    async #next() {
      if (this.#paused || this.#running) return;
      this.#running = true;
      const u = this.getNext();
      this.#curUser = u || '';
      try {
        if (!u) { this.logger.info('无待发送用户'); this.fsm.forceIdle(); this.#checkDone(); return; }
        this.ui.setUserStatus(`搜索: ${u}`, null);
        this.ui.setRetry(`${this.retry.cnt(u)}/${this.config.data.maxRetryCount}`);
        const r = await this.searchService.search(u);
        if (this.#paused) return;
        if (!r.ok) { this.bus.emit('message:failed', { username: u, error: r.error || '搜索失败', permanent: r.permanent || false }); return; }
        if (this.fsm.can('SendMessage')) this.fsm.go('SendMessage');
        const s = await this.senderService.send(u);
        if (this.#paused) return;
        if (s.ok) {
          this.bus.emit('message:sent', { username: u });
          if (this.fsm.can('Success')) this.fsm.go('Success');
          await Utils.sleep(500);
          if (this.#paused) return;
          this.fsm.forceIdle();
          if (this.getNext()) { if (this.fsm.can('SearchingUser')) this.fsm.go('SearchingUser'); setTimeout(() => this.#next(), 50); } else this.#checkDone();
        } else { this.bus.emit('message:failed', { username: u, error: s.error || '发送失败' }); }
      } catch (e) {
        // 搜索/发送抛异常不能变成 unhandled rejection 卡死整个队列：
        // 如实报失败，让上层按重试逻辑继续
        this.logger.error(`处理 ${u || '?'} 异常: ${e.message}`);
        this.bus.emit('message:failed', { username: u || '?', error: e.message || '内部异常' });
      } finally {
        this.#running = false;
      }
    }

    #checkDone() {
      if (this.#doneNotified) return;
      if (!this.config.hasTargetUsers) { if (this.stats.count > 0) { this.#doneNotified = true; this.ui.setStatus('已完成', '#30d158'); this.ui.updateProg(); this.bus.emit('all:done', { mode: 'single', status: 'success' }); this.#autoPauseAfterDone(); } return; }
      const all = this.#parsed, sent = this.stats.sent, failed = this.retry.failedList;
      const done = new Set([...sent, ...failed]);
      if (!all.every(u => done.has(u))) return;
      this.#doneNotified = true;
      const fc = failed.length, sc = sent.length;
      this.ui.updateProg();
      if (fc === 0) { this.logger.success('全部成功！'); this.ui.setStatus('全部完成', '#30d158'); this.bus.emit('all:done', { mode: 'multi', status: 'success', sentCount: sc }); }
      else if (sc === 0) { this.logger.error(`全部失败(${fc})`); this.ui.setStatus('全部失败', '#ff453a'); this.bus.emit('all:done', { mode: 'multi', status: 'all_failed', failCount: fc, failedUsers: failed }); }
      else { this.logger.warn(`完成: 成功${sc} 失败${fc}`); this.ui.setStatus(`完成 ${sc}/${sc+fc}`, '#ff9f0a'); this.bus.emit('all:done', { mode: 'multi', status: 'partial', sentCount: sc, failCount: fc, failedUsers: failed }); }
      this.#autoPauseAfterDone();
    }
    /** 任务完成后自动暂停今日任务 */
    #autoPauseAfterDone() {
      if (!this.#paused) {
        this.#paused = true;
        this.storage.set('isPaused', true);
        this.ui.setPauseBtn(true);
        const badge = document.getElementById('dfh-pbadge'); if (badge) badge.style.display = '';
        this.logger.info('今日任务已完成，自动暂停');
      }
    }

    checkDone() { this.#checkDone(); }
    resetDay() {
      this.stats.reset(); this.retry.reset(); this.messageService.resetDay(); this.#doneNotified = false;
      if (this.scheduler && this.scheduler.resetFire) this.scheduler.resetFire();
      // 新的一天自动恢复
      if (this.#paused) {
        this.#paused = false;
        this.storage.set('isPaused', false);
        this.ui.setPauseBtn(false);
        const badge = document.getElementById('dfh-pbadge'); if (badge) badge.style.display = 'none';
        this.logger.info('新的一天，自动恢复');
      }
      this.ui.updateProg();
    }

    #menu() {
      if (typeof GM_registerMenuCommand === 'undefined') return;
      try { GM_registerMenuCommand('显示面板', () => this.ui.show()); GM_registerMenuCommand('立即发送', () => this.startSend()); GM_registerMenuCommand('设置', () => document.getElementById('dfh-cfg')?.click()); GM_registerMenuCommand('历史日志', () => document.getElementById('dfh-his')?.click()); GM_registerMenuCommand('选择用户', () => document.getElementById('dfh-usr')?.click()); } catch (_) {}
    }
  }

  // ============================================================
  // §10  UpdateService — 版本自检（旁路功能：失败静默，绝不弹错误框）
  //    算法唯一实现在 core/update-check.js，由 scripts/build-version.mjs 内联到下方标记区。
  // ============================================================
  /* <<<DFH_UPDATE_CORE>>> */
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
            if (!best || compareSemver(res.json.version, best.json.version) > 0) {
              best = { json: res.json, feed: feed };
            }
            // 已经比本地新：不必等其余源
            if (floor && compareSemver(best.json.version, floor) > 0) { win(); return; }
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
/* <<<END_DFH_UPDATE_CORE>>> */

  const UpdateService = (() => {
    const KEY_AUTO = 'dfhUpdateAutoDate';
    const KEY_CACHE = 'lastUpdateCheck';
    const KEY_SKIP = 'dfhUpdateSkipVersion';
    const C = (typeof DFHUpdateCore !== 'undefined' && DFHUpdateCore) ? DFHUpdateCore : null;

    let busy = false;

    const gv = (k, d) => { try { return GM_getValue(k, d); } catch (_) { return d; } };
    const sv = (k, v) => { try { GM_setValue(k, v); } catch (_) { /* 无 GM 环境 */ } };

    /** 本地版本只认元数据里的 @version，不再维护第二份常量 */
    function localVersion() {
      try {
        if (typeof GM_info !== 'undefined' && GM_info && GM_info.script && GM_info.script.version) {
          return String(GM_info.script.version);
        }
      } catch (_) { /* 忽略 */ }
      return '';
    }

    /** GM_xmlhttpRequest 适配器：返回 { abort }，竞速胜出后用于取消其余请求 */
    function gmRequest(url, timeoutMs, cb) {
      let settled = false;
      const handle = GM_xmlhttpRequest({
        method: 'GET',
        url,
        timeout: timeoutMs,
        nocache: true,
        onload: res => {
          if (settled) return; settled = true;
          let json = null, reason = '';
          if (res.status !== 200) reason = 'status:' + res.status;
          else {
            try { json = JSON.parse(res.responseText); }
            catch (_) { reason = 'parse'; }
          }
          cb({ ok: res.status === 200 && !!json, json, reason });
        },
        onerror: () => { if (settled) return; settled = true; cb({ ok: false, reason: 'error' }); },
        ontimeout: () => { if (settled) return; settled = true; cb({ ok: false, reason: 'timeout' }); },
        onabort: () => { if (settled) return; settled = true; cb({ ok: false, reason: 'abort' }); }
      });
      return {
        abort() {
          if (settled) return; settled = true;
          try { if (handle && typeof handle.abort === 'function') handle.abort(); } catch (_) { /* 忽略 */ }
        }
      };
    }

    /** 执行一次竞速检查；全源失败时静默回落到上次成功的缓存 */
    async function check() {
      if (!C) return { ok: false, reason: 'no-core' };
      const local = localVersion();
      if (!local) return { ok: false, reason: 'no-version' };
      if (busy) return { ok: false, reason: 'busy' };
      busy = true;
      try {
        const r = await C.raceLatest({ feeds: C.FEEDS, request: gmRequest, timeoutMs: C.TIMEOUT_MS, floor: local });
        if (r && r.ok) {
          // 分端版本：优先读清单里的 android.version（三端版本号可独立演进），缺失时回落顶层 version
          const remote = (r.latest.android && typeof r.latest.android.version === 'string' && r.latest.android.version)
            || r.latest.version;
          sv(KEY_CACHE, { at: r.at, v: remote, source: r.source });
          return {
            ok: true, local, remote, latest: r.latest,
            source: r.source, isNewer: C.isNewer(remote, local), cached: false
          };
        }
        const cached = gv(KEY_CACHE, null);
        return { ok: false, reason: 'offline', local, cached: cached || null };
      } catch (_) {
        return { ok: false, reason: 'exception', local };
      } finally {
        busy = false;
      }
    }

    /** 手动检查：三种文案，由设置面板展示 */
    async function manualCheck() {
      if (!localVersion()) return { ok: false, isNewer: false, text: '暂时无法检查', color: '#8e8e93' };
      const r = await check();
      if (!r.ok) return { ok: false, isNewer: false, text: '暂时无法检查', color: '#8e8e93' };
      if (r.isNewer) return { ...r, text: `发现新版本 v${r.remote}`, color: '#0a84ff' };
      return { ...r, text: `已是最新（v${r.local}）`, color: '#30d158' };
    }

    /** 面板内更新横幅：去更新 / 稍后（记住版本号不再提示） */
    function showBanner(info) {
      const slot = document.getElementById('dfh-update-slot');
      if (!slot) return false;
      slot.innerHTML = '';
      const el = document.createElement('div');
      el.id = 'dfh-update-banner';
      el.style.cssText = 'margin:10px 12px 0;padding:10px 12px;border-radius:10px;background:rgba(10,132,255,0.14);border:0.5px solid rgba(10,132,255,0.35);font-size:12px;line-height:1.5;user-select:none';
      const brief = String((info.latest && info.latest.changelog) || '')
        .split('\n').filter(Boolean).slice(0, 2).join(' · ');
      el.innerHTML = `<div style="font-weight:600;color:var(--dfh-t1);margin-bottom:4px">发现新版本 v${Utils.esc(info.remote)}</div>
<div style="color:var(--dfh-t2);margin-bottom:8px">${Utils.esc(brief || '点击「去更新」查看详情')}</div>
<div style="display:flex;gap:8px"><button class="dfh-btn dfh-btn-b" id="dfh-upd-go" style="flex:1;padding:6px">去更新</button><button class="dfh-btn dfh-btn-s" id="dfh-upd-later" style="flex:1;padding:6px">稍后</button></div>`;
      slot.appendChild(el);
      el.querySelector('#dfh-upd-go').onclick = () => {
        const url = info.latest && info.latest.userscript && info.latest.userscript.install;
        if (!url) return;
        try {
          if (typeof GM_openInTab === 'function') { GM_openInTab(url, { active: true, insert: true }); return; }
        } catch (_) { /* 落到 window.open */ }
        try { window.open(url, '_blank'); } catch (_) { /* 静默 */ }
      };
      el.querySelector('#dfh-upd-later').onclick = () => { sv(KEY_SKIP, String(info.remote)); el.remove(); };
      return true;
    }

    /** 每天最多一次：用日期字符串判断，不注册任何定时器 */
    async function autoCheck() {
      if (!C) return;
      const today = Utils.today();
      if (!C.shouldCheckToday(gv(KEY_AUTO, ''), today)) return;
      sv(KEY_AUTO, today);
      const r = await check();
      if (!r.ok || !r.isNewer) return;
      if (String(gv(KEY_SKIP, '')) === String(r.remote)) return;
      if (!showBanner(r)) setTimeout(() => showBanner(r), 1200);
    }

    function init() {
      setTimeout(() => { autoCheck().catch(() => { /* 静默 */ }); }, 2000);
    }

    return { init, check, manualCheck, showBanner, localVersion };
  })();

  // ============================================================
  // 启动（单实例守卫：抖音 SPA 会多次触发 onPageFinished → 多次注入，
  // 不守卫会出现两套调度器并行发送——搜索和发送互相穿插、回车被聊天页吃掉）
  // ============================================================
  const app = window.__DFH_APP || new App();
  window.__DFH_APP = app;
  const boot = () => {
    if (!document.body) { setTimeout(boot, 100); return; }
    app.init();
    // 防止面板被页面框架隐藏：3秒后检查面板是否存在
    setTimeout(() => {
      const p = document.getElementById('dfh-panel');
      const r = document.getElementById('dfh-reopen');
      if (!p && !r) {
        console.warn('[DFH] 面板未创建，尝试重新初始化');
        app.ui.create();
      }
    }, 3000);
    UpdateService.init();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
