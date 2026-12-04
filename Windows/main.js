'use strict';

const { app, BrowserWindow, ipcMain, session, shell, Notification, Tray, Menu, nativeImage, nativeTheme } = require('electron');
const fs = require('fs');
const path = require('path');

// 应用本身不需要打开任何外部链接，统一拦截自定义协议
const originalOpenExternal = shell.openExternal.bind(shell);
shell.openExternal = async url => {
  try {
    const u = new URL(String(url));
    if (u.protocol === 'https:' && (u.hostname === 'www.douyin.com' || u.hostname === 'douyin.com')) {
      return originalOpenExternal(u.href);
    }
    sendToUI('log', { level: 'WARNING', msg: `已拦截外部链接: ${String(url).slice(0, 80)}`, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
  } catch (_) { /* ignore */ }
};

// 资源目录：开发时指向仓库根，打包后指向 extraResources（process.resourcesPath）
const RES_DIR = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
const CORE_DIR = path.join(RES_DIR, 'core');
const USERJS_PATH = path.join(RES_DIR, '猴管', 'DouyinFireHelper.user.js');

const { buildInjectionScript } = require(path.join(CORE_DIR, 'injector.js'));
const { createStore } = require('./secure-store');

// ------------------------------------------------------------------
// 常量
// ------------------------------------------------------------------
const ENGINE_PARTITION = 'persist:engine';
const DOUYIN_URL = 'https://www.douyin.com';
const CHAT_URL = 'https://www.douyin.com/chat?isPopup=1';
const LOGIN_PAGE = path.join(__dirname, 'renderer', 'login.html');

// 抖音网页版需要桌面 UA；覆盖 Electron 默认 UA 以免被识别拦截
const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// 应用 logo（渲染层资源），窗口与托盘统一使用
const LOGO_PATH = path.join(__dirname, 'renderer', 'assets', 'logo.png');
let APP_ICON = null;
try {
  APP_ICON = nativeImage.createFromBuffer(fs.readFileSync(LOGO_PATH));
} catch (e) {
  APP_ICON = null;
}

// 兜底托盘图标（16x16 橙色圆点 PNG）
const TRAY_ICON_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAANElEQVR4nGNgoAX4n6/8HxsmWyNRBhGrGachFBlAqmYMQ0YNoIIBA58OqJKUiTGIoEZyAADwY6RQycSAHAAAAABJRU5ErkJggg==';
const TRAY_ICON = APP_ICON
  ? APP_ICON.resize({ width: 16, height: 16 })
  : nativeImage.createFromDataURL(`data:image/png;base64,${TRAY_ICON_B64}`);

let uiWin = null;
let engineWin = null;
let loginWin = null;
let tray = null;
let injectionScript = null;
let secureStore = null;
let lastNotificationAt = 0;
let engineTaskRunning = false;

// 预编译注入脚本（gm-shim + user.js 主体 + hookup）
try {
  injectionScript = buildInjectionScript({
    userjsPath: USERJS_PATH,
    gmShimPath: path.join(CORE_DIR, 'gm-shim.js'),
    hookupPath: path.join(CORE_DIR, 'hookup.js'),
  }).script;
  console.log('[DFH] 注入脚本已构建，长度', injectionScript.length);
} catch (e) {
  console.error('[DFH] 注入脚本构建失败:', e.message);
}

// ------------------------------------------------------------------
// 工具
// ------------------------------------------------------------------
function engineSession() { return session.fromPartition(ENGINE_PARTITION); }

function sendToUI(type, data) {
  if (uiWin && !uiWin.isDestroyed()) uiWin.webContents.send('ui:event', { type, data });
}

function parseCookies(str) {
  const list = [];
  String(str || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i > 0) {
      const name = part.slice(0, i).trim();
      const value = part.slice(i + 1).trim();
      if (name) list.push({ name, value });
    }
  });
  return list;
}

async function getCookieString() {
  const cookies = await engineSession().cookies.get({ url: DOUYIN_URL });
  return cookies.map(c => `${c.name}=${c.value}`).join('; ');
}

async function setCookieString(str) {
  const list = parseCookies(str);
  if (!list.length) return { ok: false, count: 0, reason: '未解析到有效 cookie' };
  let ok = 0;
  for (const c of list) {
    try {
      await engineSession().cookies.set({ url: DOUYIN_URL, name: c.name, value: c.value });
      ok++;
    } catch (e) { /* 单个失败忽略 */ }
  }
  await engineSession().cookies.flushStore();
  return { ok: ok > 0, count: ok };
}

async function clearCookies() {
  const s = engineSession();
  const cookies = await s.cookies.get({ url: DOUYIN_URL });
  for (const c of cookies) {
    await s.cookies.remove(DOUYIN_URL, c.name);
  }
  await s.cookies.flushStore();
}

// ------------------------------------------------------------------
// 引擎窗口（调试模式下可见，并打开 DevTools）
// ------------------------------------------------------------------
function createEngineWindow() {
  if (engineWin && !engineWin.isDestroyed()) return engineWin;
  const debugEngine = secureStore ? secureStore.get('debugEngine', false) : false;

  engineWin = new BrowserWindow({
    width: 1280,
    height: 800,
    show: debugEngine,
    title: '抖音续火助手 · 引擎调试窗口',
    icon: APP_ICON || undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload-engine.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      partition: ENGINE_PARTITION,
    },
  });

  engineWin.webContents.on('did-finish-load', injectCore);
  engineWin.webContents.on('did-fail-load', (_e, code, desc, url) => {
    // -3 = ERR_ABORTED（正常跳转/重载），忽略
    if (code !== -3) sendToUI('engine-status', { status: 'load-failed', code, desc, url });
  });
  engineWin.webContents.on('render-process-gone', (_e, details) => {
    sendToUI('engine-status', { status: 'crashed', details });
  });
  engineWin.on('closed', () => { engineWin = null; });

  return engineWin;
}

async function injectCore() {
  if (!engineWin || engineWin.isDestroyed() || !injectionScript) return;
  try {
    await engineWin.webContents.executeJavaScript(injectionScript, true);
    sendToUI('engine-status', { status: 'injected' });
    const debugEngine = secureStore ? secureStore.get('debugEngine', false) : false;
    if (debugEngine) {
      engineWin.show();
      engineWin.webContents.openDevTools({ mode: 'detach' });
      sendToUI('log', { level: 'INFO', msg: '引擎调试窗口已打开', time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
    }
  } catch (e) {
    sendToUI('engine-status', { status: 'inject-failed', error: String(e) });
  }
}

async function engineCommand(cmd, args) {
  if (!engineWin || engineWin.isDestroyed()) return { error: '引擎未启动' };
  const argsJson = args === undefined ? 'undefined' : JSON.stringify(args);
  const code = `(window.__dfhCommand && window.__dfhCommand(${JSON.stringify(cmd)}, ${argsJson})) || null`;
  try {
    return await engineWin.webContents.executeJavaScript(code, true);
  } catch (e) {
    return { error: String(e) };
  }
}

async function startEngine() {
  engineSession().setUserAgent(CHROME_UA);
  const win = createEngineWindow();
  sendToUI('engine-status', { status: 'loading' });
  await win.loadURL(CHAT_URL);
}

function stopEngine() {
  engineTaskRunning = false;
  if (engineWin && !engineWin.isDestroyed()) {
    engineWin.destroy();
    engineWin = null;
  }
  sendToUI('engine-status', { status: 'stopped' });
}

// ------------------------------------------------------------------
// 登录窗口（获取 cookie）
// ------------------------------------------------------------------
function startLogin() {
  if (loginWin && !loginWin.isDestroyed()) { loginWin.focus(); return; }
  loginWin = new BrowserWindow({
    width: 520,
    height: 680,
    title: '登录抖音',
    icon: APP_ICON || undefined,
    autoHideMenuBar: true,
    resizable: false,
    webPreferences: {
      partition: ENGINE_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });
  engineSession().setUserAgent(CHROME_UA);
  loginWin.loadFile(LOGIN_PAGE);
  loginWin.on('closed', () => { loginWin = null; });

  // 登录成功后自动关闭窗口，并启动引擎以便立即获取好友列表
  const timer = setInterval(async () => {
    if (!loginWin || loginWin.isDestroyed()) { clearInterval(timer); return; }
    try {
      const cookies = await engineSession().cookies.get({ url: DOUYIN_URL });
      if (cookies.some(c => c.name === 'sessionid' && c.value)) {
        clearInterval(timer);
        const str = await getCookieString();
        if (secureStore) secureStore.set('cookie', str);
        sendToUI('login-done', { cookie: str });
        if (loginWin && !loginWin.isDestroyed()) loginWin.close();
        startEngine();
      }
    } catch (e) { /* ignore */ }
  }, 1200);
}

// ------------------------------------------------------------------
// UI 窗口
// ------------------------------------------------------------------
function createUIWindow() {
  uiWin = new BrowserWindow({
    width: 980,
    height: 760,
    minWidth: 760,
    minHeight: 600,
    title: '抖音续火助手 v5.2.20',
    icon: APP_ICON || undefined,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0d0d1a' : '#f5f6fa',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload-ui.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  uiWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // 关闭行为由设置决定：每次询问 / 最小化 / 退出
  uiWin.on('close', e => {
    if (app.isQuitting) return;
    e.preventDefault();
    if (engineTaskRunning) {
      sendToUI('close-request', { running: true });
      return;
    }
    const behavior = secureStore ? secureStore.get('closeBehavior', null) : null;
    if (behavior && behavior.remember && behavior.action) {
      if (behavior.action === 'quit') { app.isQuitting = true; app.quit(); }
      else uiWin.hide();
      return;
    }
    if (uiWin && !uiWin.isDestroyed()) sendToUI('close-request');
  });
  uiWin.on('closed', () => { uiWin = null; });
}

function createTray() {
  tray = new Tray(TRAY_ICON);
  tray.setToolTip('抖音续火助手 v5.2.20');
  const menu = Menu.buildFromTemplate([
    { label: '打开主界面', click: () => { if (!uiWin || uiWin.isDestroyed()) createUIWindow(); else { uiWin.show(); uiWin.focus(); } } },
    { type: 'separator' },
    {
      label: '退出', click: () => {
        if (engineTaskRunning && uiWin && !uiWin.isDestroyed()) {
          uiWin.show();
          sendToUI('close-request', { running: true });
        } else {
          app.isQuitting = true;
          app.quit();
        }
      }
    },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => {
    if (!uiWin || uiWin.isDestroyed()) createUIWindow(); else { uiWin.show(); uiWin.focus(); }
  });
}

// ------------------------------------------------------------------
// IPC（渲染进程 → 主进程）
// ------------------------------------------------------------------
ipcMain.handle('get-state', async () => ({
  cookie: await getCookieString(),
  engineRunning: !!(engineWin && !engineWin.isDestroyed()),
}));
ipcMain.handle('save-cookie', async (_e, str) => {
  const r = await setCookieString(str);
  if (r.ok && secureStore) secureStore.set('cookie', str);
  return r;
});
ipcMain.handle('get-cookie', () => getCookieString());
ipcMain.handle('clear-cookie', async () => {
  await clearCookies();
  if (secureStore) secureStore.del('cookie');
  return true;
});
ipcMain.handle('start-login', () => startLogin());
ipcMain.handle('finish-login', () => getCookieString());
ipcMain.handle('start-engine', () => startEngine());
ipcMain.handle('stop-engine', () => stopEngine());
ipcMain.handle('engine-command', (_e, cmd, args) => engineCommand(cmd, args));
ipcMain.handle('store-get', (_e, key) => (secureStore ? secureStore.get(key, null) : null));
ipcMain.handle('store-set', (_e, key, value) => {
  if (secureStore) secureStore.set(key, value);
  return true;
});
ipcMain.handle('set-debug-mode', (_e, enabled) => {
  const value = !!enabled;
  if (secureStore) secureStore.set('debugEngine', value);
  if (engineWin && !engineWin.isDestroyed()) {
    if (value) {
      engineWin.show();
      engineWin.webContents.openDevTools({ mode: 'detach' });
    } else {
      engineWin.webContents.closeDevTools();
      engineWin.hide();
    }
  }
  return true;
});
ipcMain.handle('get-close-behavior', () => (secureStore ? secureStore.get('closeBehavior', { action: 'ask', remember: false }) : { action: 'ask', remember: false }));
ipcMain.handle('close-action', (_e, action, remember) => {
  if (remember && secureStore) secureStore.set('closeBehavior', { action, remember: true });
  if (action === 'quit') {
    app.isQuitting = true;
    app.quit();
  } else if (uiWin && !uiWin.isDestroyed()) {
    uiWin.hide();
  }
  return true;
});

// 引擎窗口事件 → 校验后转发给 UI
const ALLOWED_ENGINE_EVENTS = new Set(['ready', 'log', 'state', 'sent', 'failed', 'done', 'error', 'store', 'notification', 'pressEnter']);
ipcMain.on('engine:event', async (_e, payload) => {
  const { ev, json } = payload || {};
  if (!ALLOWED_ENGINE_EVENTS.has(ev) || typeof json !== 'string' || json.length > 20000) return;
  if (ev === 'pressEnter') {
    if (engineWin && !engineWin.isDestroyed()) {
      const debugEngine = secureStore ? secureStore.get('debugEngine', false) : false;
      const wc = engineWin.webContents;
      if (!debugEngine) {
        // 无头模式：用 CDP 发送真实键盘事件，避免为发消息弹出浏览器窗口
        try {
          const dbg = wc.debugger;
          if (!dbg.isAttached()) dbg.attach('1.3');
          const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
          await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
          await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'char', text: '\r', ...base });
          await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
          if (dbg.isAttached()) dbg.detach();
          return;
        } catch (err) { /* fall through */ }
      }
      try {
        engineWin.show();
        engineWin.focus();
        wc.focus();
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
        wc.sendInputEvent({ type: 'char', keyCode: 'Enter' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
      } catch (err) { /* ignore */ }
    }
    return;
  }
  let data = null;
  try { data = JSON.parse(json); } catch (err) { return; }

  if (ev === 'ready') engineTaskRunning = !!(data && ['SearchingUser', 'SendMessage'].includes(data.state));
  if (ev === 'state') engineTaskRunning = !!(data && ['SearchingUser', 'SendMessage'].includes(data.to));
  if (ev === 'done') engineTaskRunning = false;

  if (ev === 'notification') {
    const now = Date.now();
    if (now - lastNotificationAt < 10000) return;
    lastNotificationAt = now;
    try {
      new Notification({ title: String(data.title || '抖音续火助手').slice(0, 64), body: String(data.text || '').slice(0, 200), silent: false }).show();
    } catch (err) { /* ignore */ }
  }
  sendToUI(ev, data);
});

// ------------------------------------------------------------------
// 生命周期
// ------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (uiWin && !uiWin.isDestroyed()) { uiWin.show(); uiWin.focus(); }
  });

  // 多层阻止自定义协议（例如 bitbrowser://），避免触发 Windows 选应用弹窗
  app.on('web-contents-created', (_e, contents) => {
    const allowed = url => {
      try {
        const u = new URL(url);
        if (['file:', 'about:', 'data:', 'blob:'].includes(u.protocol)) return true;
        return u.protocol === 'https:' && (u.hostname === 'www.douyin.com' || u.hostname === 'douyin.com');
      } catch (_) { return false; }
    };
    contents.on('will-navigate', (event, url) => { if (!allowed(url)) event.preventDefault(); });
    contents.on('will-redirect', (event, url) => { if (!allowed(url)) event.preventDefault(); });
    contents.on('will-frame-navigate', (event, url) => { if (!allowed(url)) event.preventDefault(); });
    contents.on('will-attach-webview', (event, _webPreferences, params) => {
      if (!allowed(params && params.src)) event.preventDefault();
    });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.session.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission !== 'external_protocol');
    });
    if (!contents.session.__dfhProtocolGuard) {
      contents.session.__dfhProtocolGuard = true;
      try {
        contents.session.webRequest.onBeforeRequest((details, callback) => {
          if (/^bitbrowser:/i.test(details.url)) return callback({ cancel: true });
          // 抖音页面会探测本机 Chrome 扩展，直接取消，避免大量 ERR_FAILED 噪音
          if (/^chrome-extension:/i.test(details.url)) return callback({ cancel: true });
          callback({});
        });
        // imapi.douyin.com 的会话/消息接口偶发 CORS 头缺失或重复，统一规范化为单值
        const corsRequestedHeaders = new Map();
        contents.session.webRequest.onBeforeSendHeaders(
          { urls: ['https://imapi.douyin.com/*'] },
          (details, callback) => {
            const requestHeaders = details.requestHeaders || {};
            for (const key of Object.keys(requestHeaders)) {
              if (key.toLowerCase() === 'access-control-request-headers') {
                const v = Array.isArray(requestHeaders[key]) ? requestHeaders[key].join(',') : String(requestHeaders[key] || '');
                if (v) corsRequestedHeaders.set(details.requestId, v);
                break;
              }
            }
            callback({ requestHeaders });
          }
        );
        contents.session.webRequest.onHeadersReceived(
          { urls: ['https://imapi.douyin.com/*'] },
          (details, callback) => {
            const headers = Object.assign({}, details.responseHeaders || {});
            const removeCaseInsensitive = name => {
              for (const key of Object.keys(headers)) {
                if (key.toLowerCase() === name.toLowerCase()) delete headers[key];
              }
            };
            const setSingle = (name, value) => {
              removeCaseInsensitive(name);
              headers[name] = [String(value)];
            };
            let requestedHeaders = corsRequestedHeaders.get(details.requestId) || '';
            if (!requestedHeaders) {
              const requestHeaders = details.requestHeaders || {};
              for (const key of Object.keys(requestHeaders)) {
                if (key.toLowerCase() === 'access-control-request-headers') {
                  requestedHeaders = Array.isArray(requestHeaders[key]) ? requestHeaders[key].join(',') : String(requestHeaders[key] || '');
                  break;
                }
              }
            }
            setSingle('Access-Control-Allow-Origin', 'https://www.douyin.com');
            setSingle('Access-Control-Allow-Credentials', 'true');
            setSingle('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
            setSingle('Access-Control-Allow-Headers', requestedHeaders || '*');
            corsRequestedHeaders.delete(details.requestId);
            callback({ responseHeaders: headers });
          }
        );
      } catch (e) {
        console.error('[DFH] 请求拦截注册失败:', e.message);
      }
    }
  });

  app.whenReady().then(async () => {
    secureStore = createStore(app.getPath('userData'));
    const savedCookie = secureStore.get('cookie', '');
    if (savedCookie) {
      const cookies = await engineSession().cookies.get({ url: DOUYIN_URL });
      if (!cookies.some(c => c.name === 'sessionid' && c.value)) await setCookieString(savedCookie);
    }
    createUIWindow();
    createTray();
    if (secureStore.get('autoStartEngine', true)) setTimeout(() => startEngine(), 800);
  });

  // 关闭所有窗口不退出（托盘控制退出）
  app.on('window-all-closed', () => { /* 保持后台运行 */ });

  app.on('before-quit', () => { app.isQuitting = true; });
}
