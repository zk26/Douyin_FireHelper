'use strict';

const { app, BrowserWindow, BrowserView, ipcMain, session, shell, Notification, Tray, Menu, nativeImage, nativeTheme } = require('electron');
const fs = require('fs');
const path = require('path');

// 应用本身不需要打开任何外部链接，统一拦截自定义协议。
// 唯一的例外：更新提示里「现在更新」要打开的下载页，由主进程按 URL 精确放行。
const externalAllowPrefixes = [];
const originalOpenExternal = shell.openExternal.bind(shell);
shell.openExternal = async url => {
  try {
    const u = new URL(String(url));
    if (u.protocol === 'https:' && (u.hostname === 'www.douyin.com' || u.hostname === 'douyin.com')) {
      return originalOpenExternal(u.href);
    }
    if (u.protocol === 'https:' && externalAllowPrefixes.some(p => u.href.startsWith(p))) {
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
const { checkForUpdate, notifyBackend } = require('./update-check');
const { createStore } = require('./secure-store');

// ------------------------------------------------------------------
// 常量
// ------------------------------------------------------------------
const ENGINE_PARTITION = 'persist:engine';
const DOUYIN_URL = 'https://www.douyin.com';
const CHAT_URL = 'https://www.douyin.com/chat?isPopup=1';
const LOGIN_PAGE = path.join(__dirname, 'renderer', 'login.html');
// 抖音专用登录页（扫码 + 手机号），douyin.com 首页的登录浮层在小窗口里会被裁切
const LOGIN_PAGE_URL =
  'https://www.douyin.com/login_page?service=https%3A%2F%2Fwww.douyin.com&next_url=https%3A%2F%2Fwww.douyin.com%2F&type=2';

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
let loginView = null;
let loginRect = null;
let loginViewExpanded = false;
let loginViewReady = false;
let loginLoadWatchdog = null;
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
function sendLoginStatus(status) {
  if (loginWin && !loginWin.isDestroyed()) loginWin.webContents.send('login-status', status);
}

function startLogin() {
  if (loginWin && !loginWin.isDestroyed()) { loginWin.focus(); return; }
  loginWin = new BrowserWindow({
    width: 660,
    height: 780,
    title: '登录抖音',
    icon: APP_ICON || undefined,
    autoHideMenuBar: true,
    resizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'login-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  engineSession().setUserAgent(CHROME_UA);
  loginWin.loadFile(LOGIN_PAGE);

  // 登录页内嵌 BrowserView：guest 尺寸由主进程 setBounds 精确控制，
  // 避免 <webview> 在 flex 布局下 guest 视口卡在初始尺寸的问题
  loginView = new BrowserView({
    webPreferences: {
      partition: ENGINE_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  loginWin.setBrowserView(loginView);
  // 加载完成前保持 0×0 隐藏，让渲染层卡片中央的加载动画露出来；dom-ready 后再展开
  loginView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  loginRect = null;
  loginViewExpanded = false;
  loginViewReady = false;
  loginView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  loginView.webContents.loadURL(LOGIN_PAGE_URL);

  loginView.webContents.on('did-start-loading', () => sendLoginStatus('loading'));
  loginView.webContents.on('did-fail-load', (_e, code) => {
    if (code !== -3) sendLoginStatus('error');
  });
  loginView.webContents.on('did-navigate', (_e, url) => {
    sendLoginStatus(/login_page|passport/.test(url || '') ? 'input' : 'ok');
  });
  loginView.webContents.on('dom-ready', async () => {
    loginViewReady = true;
    try {
      const sw = await loginView.webContents.executeJavaScript('document.documentElement.scrollWidth');
      const b = loginView.getBounds();
      if (sw > b.width) loginView.webContents.setZoomFactor(Math.max(b.width / sw, 0.7));
      else loginView.webContents.setZoomFactor(1);
    } catch (e) { /* ignore */ }
    if (!loginViewExpanded && loginRect) {
      loginView.setBounds(loginRect);
      loginViewExpanded = true;
      if (loginLoadWatchdog) { clearTimeout(loginLoadWatchdog); loginLoadWatchdog = null; }
    }
    sendLoginStatus('ready');
  });
  // 看门狗：加载被卡住（如跳转被拦、网络异常）时转成可重试的错误态，不让动画无限转
  if (loginLoadWatchdog) clearTimeout(loginLoadWatchdog);
  loginLoadWatchdog = setTimeout(() => {
    if (!loginViewExpanded) sendLoginStatus('error');
  }, 20000);

  loginWin.on('closed', () => {
    if (loginView) {
      if (!loginView.webContents.isDestroyed()) loginView.webContents.close();
      loginView = null;
    }
    loginWin = null;
  });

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
    title: '抖音续火助手 v5.3.3',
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
  tray.setToolTip('抖音续火助手 v5.3.3');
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
// 更新检查（旁路功能）：四源竞速取最高版本，命中新版本后：
//   1) 落盘 + 一行日志；
//   2) 推给渲染层弹窗（最高优先级，三个按钮）；
//   3) 启用后端回调时按 CallbackService 的格式推给 localhost。
// 任何环节失败都静默，不阻塞主流程。
// 注意：本段必须在模块顶层——get-state 与 engine:event 两个处理器在
// gotLock 分支之外注册，块级声明会让它们抛 ReferenceError。
// ------------------------------------------------------------------
const UPDATE_IDLE_MS = 5 * 60 * 1000; // 「休息时更新」的空闲等待
let pendingUpdate = null;              // { version, changelog, url, source, local }
let updateDeferred = false;            // 用户选了「休息时更新」
let updateIdleTimer = null;

function updateLog(level, msg) {
  try { sendToUI('log', { level, msg, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) }); } catch (_) { /* 忽略 */ }
  try {
    // 便携版没有控制台，落一行到用户数据目录，方便排查
    fs.appendFileSync(path.join(app.getPath('userData'), 'update-check.log'),
      `[${new Date().toISOString()}] ${level} ${msg}\n`, 'utf8');
  } catch (_) { /* 忽略 */ }
}

function rememberPending(info) {
  pendingUpdate = info;
  if (secureStore) secureStore.set('pendingUpdate', info);
  if (info && info.url && !externalAllowPrefixes.includes(info.url)) externalAllowPrefixes.push(info.url);
}

function clearPending() {
  pendingUpdate = null;
  updateDeferred = false;
  clearTimeout(updateIdleTimer);
  if (secureStore) secureStore.del('pendingUpdate');
}

/** 真正执行更新：打开下载页（绝不自覆盖便携版自身文件） */
async function applyUpdate(reason) {
  const info = pendingUpdate;
  if (!info || !info.url) return false;
  updateDeferred = false;
  clearTimeout(updateIdleTimer);
  if (!externalAllowPrefixes.includes(info.url)) externalAllowPrefixes.push(info.url);
  try {
    await shell.openExternal(info.url);
    updateLog('INFO', `已打开 v${info.version} 下载页（${reason}）`);
    sendToUI('update-applied', { version: info.version, reason });
    clearPending();
    return true;
  } catch (_) {
    updateLog('WARNING', '打开下载页失败，请手动访问 Release 页面');
    return false;
  }
}

/** 「休息时更新」：空闲 5 分钟后执行；期间若开始续火，等任务结束再执行 */
function scheduleDeferredUpdate() {
  if (!pendingUpdate) return false;
  updateDeferred = true;
  clearTimeout(updateIdleTimer);
  updateIdleTimer = setTimeout(() => {
    if (!updateDeferred || !pendingUpdate) return;
    if (engineTaskRunning) return; // 正在续火 → 交给 done 事件触发
    applyUpdate('空闲 5 分钟');
  }, UPDATE_IDLE_MS);
  return true;
}

async function runUpdateCheck() {
  try {
    const core = require(path.join(CORE_DIR, 'update-check.js'));
    const localVersion = app.getVersion();
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const lastDate = secureStore ? secureStore.get('updateAutoDate', '') : '';
    if (!core.shouldCheckToday(lastDate, todayStr)) return;
    if (secureStore) secureStore.set('updateAutoDate', todayStr);

    const r = await checkForUpdate({ core, localVersion });
    if (!r.ok) {
      updateLog('WARNING', '更新检查: 暂时无法检查（已静默降级，不影响使用）');
      return;
    }
    if (!r.isNewer) {
      updateLog('INFO', `更新检查: 已是最新 v${localVersion}`);
      return;
    }
    const info = {
      version: r.remote,
      local: localVersion,
      changelog: r.latest.changelog || '',
      url: (r.latest.windows && r.latest.windows.url) || '',
      source: r.source,
    };
    if (!info.url) {
      updateLog('WARNING', `发现新版本 v${r.remote}，但清单里没有 Windows 下载地址`);
      return;
    }
    rememberPending(info);
    updateLog('INFO', `发现新版本 v${r.remote}（本地 v${localVersion}，来源 ${r.source}，${r.elapsed}ms）`);
    sendToUI('update-available', info);

    if (secureStore && secureStore.get('enableCallback', false)) {
      const port = Number(secureStore.get('callbackPort', 7788)) || 7788;
      await notifyBackend({
        event: 'update-available',
        local: localVersion,
        remote: r.remote,
        source: r.source,
        url: (r.latest.userscript && r.latest.userscript.install) || '',
        changelog: r.latest.changelog || '',
      }, port);
    }
  } catch (_) {
    // 旁路功能：任何异常都不影响主流程
  }
}

// ------------------------------------------------------------------
// IPC（渲染进程 → 主进程）
// ------------------------------------------------------------------
ipcMain.handle('get-state', async () => ({
  cookie: await getCookieString(),
  engineRunning: !!(engineWin && !engineWin.isDestroyed()),
  version: app.getVersion(),
  update: pendingUpdate,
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
// 渲染层上报登录卡片区域 → BrowserView 按此定位（展开前只记录，展开后即时生效）
ipcMain.on('login-rect', (_e, r) => {
  loginRect = {
    x: Math.round(r.x),
    y: Math.round(r.y),
    width: Math.max(1, Math.round(r.width)),
    height: Math.max(1, Math.round(r.height)),
  };
  if (!loginView || !loginWin || loginWin.isDestroyed()) return;
  // 渲染层上报晚于 dom-ready 时立即展开，而不是永远停在 0×0（否则卡片空白）
  if (loginViewReady && !loginViewExpanded) {
    loginView.setBounds(loginRect);
    loginViewExpanded = true;
    if (loginLoadWatchdog) { clearTimeout(loginLoadWatchdog); loginLoadWatchdog = null; }
  } else if (loginViewExpanded) {
    loginView.setBounds(loginRect);
  }
});
// 渲染层点「重新加载」：收起视图露出加载动画，重新拉登录页
ipcMain.handle('login-retry', () => {
  if (!loginView || loginView.webContents.isDestroyed()) return;
  loginView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  loginViewExpanded = false;
  loginViewReady = false;
  sendLoginStatus('loading');
  if (loginLoadWatchdog) clearTimeout(loginLoadWatchdog);
  loginLoadWatchdog = setTimeout(() => {
    if (!loginViewExpanded) sendLoginStatus('error');
  }, 20000);
  loginView.webContents.loadURL(LOGIN_PAGE_URL);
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

  // 「休息时更新」：开跑就暂停空闲计时，跑完立刻更新
  if (engineTaskRunning && updateDeferred) clearTimeout(updateIdleTimer);
  if (ev === 'done' && updateDeferred && pendingUpdate) applyUpdate('续火任务已完成');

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
        // 登录页会在 sso/passport 等 douyin 子域间跳转，必须放行整个 douyin.com 后缀
        return u.protocol === 'https:' && (u.hostname === 'douyin.com' || u.hostname.endsWith('.douyin.com'));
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
      // 外链协议（bytedance:// 等）走 'external' / 'openExternal' 权限，必须拒绝，
      // 否则 Windows 会弹「获取打开此 bytedance 链接的应用」系统对话框
      callback(!['external', 'external_protocol', 'openExternal'].includes(permission));
    });
    contents.session.setPermissionCheckHandler((_wc, permission) =>
      !['external', 'external_protocol', 'openExternal'].includes(permission));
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

  // IPC：渲染层主动查版本 / 触发检查 / 处理三个按钮
  ipcMain.handle('update-check', async () => {
    try {
      const core = require(path.join(CORE_DIR, 'update-check.js'));
      const localVersion = app.getVersion();
      const r = await checkForUpdate({ core, localVersion });
      if (!r.ok) return { ok: false };
      const info = {
        version: r.remote,
        local: localVersion,
        changelog: r.latest.changelog || '',
        url: (r.latest.windows && r.latest.windows.url) || '',
        source: r.source,
      };
      if (r.isNewer && info.url) rememberPending(info);
      return { ok: true, isNewer: !!r.isNewer, ...info };
    } catch (_) {
      return { ok: false };
    }
  });

  ipcMain.handle('update-action', async (_e, action) => {
    if (action === 'now') return { ok: await applyUpdate('用户选择现在更新') };
    if (action === 'later') return { ok: scheduleDeferredUpdate() };
    if (action === 'cancel') return { ok: true };
    return { ok: false };
  });


  app.whenReady().then(async () => {
    secureStore = createStore(app.getPath('userData'));
    // 上次已发现但没处理的更新（用户点了取消/休息时更新）：重启后依然能在底栏找回
    const savedPending = secureStore.get('pendingUpdate', null);
    if (savedPending && savedPending.version && savedPending.url) rememberPending(savedPending);
    const savedCookie = secureStore.get('cookie', '');
    if (savedCookie) {
      const cookies = await engineSession().cookies.get({ url: DOUYIN_URL });
      if (!cookies.some(c => c.name === 'sessionid' && c.value)) await setCookieString(savedCookie);
    }
    createUIWindow();
    createTray();
    if (secureStore.get('autoStartEngine', true)) setTimeout(() => startEngine(), 800);
    setTimeout(() => { runUpdateCheck(); }, 4000);
  });

  // 关闭所有窗口不退出（托盘控制退出）
  app.on('window-all-closed', () => { /* 保持后台运行 */ });

  app.on('before-quit', () => { app.isQuitting = true; });
}
