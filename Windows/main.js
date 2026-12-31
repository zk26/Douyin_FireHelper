'use strict';

const { app, BrowserWindow, BrowserView, ipcMain, session, shell, Notification, Tray, Menu, nativeImage, nativeTheme, net, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { randomUUID } = require('crypto');

// 应用本身不需要打开任何外部链接，统一拦截自定义协议。
// 应用内更新不再跳浏览器：新版安装包由主进程直接下载到软件所在目录并自动替换。
const externalAllowPrefixes = [];
const originalOpenExternal = shell.openExternal.bind(shell);
shell.openExternal = async url => {
  try {
    const u = new URL(String(url));
    if (u.protocol === 'https:' && (u.hostname === 'www.douyin.com' || u.hostname === 'douyin.com')) {
      return originalOpenExternal(u.href);
    }
    // 站内更新走不通时允许跳转 GitHub 官网发布页手动下载
    if (u.protocol === 'https:' && u.hostname === 'github.com' &&
        u.pathname.startsWith('/zk26/Douyin_FireHelper/')) {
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
// core 的 SemVer 比较：pendingUpdate 恢复 / 记忆时用它过滤已过期的记录
const updateCore = require(path.join(CORE_DIR, 'update-check.js'));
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
let engineTaskRunning = false; // 任一账号正在发送
const engines = new Map();     // accountId -> { win, taskRunning }：每账号独立引擎，定时各自运行

function refreshTaskRunningFlag() {
  engineTaskRunning = [...engines.values()].some(entry => entry.taskRunning);
}

function engineName(id) {
  return accounts().find(account => account.id === id)?.name || id;
}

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
const ACCOUNT_KEYS = new Set(['cookie', 'config', 'lastTargetCount', 'interruptedTask']);
let activeAccount = 'default';
let accountQueue = Promise.resolve();
let taskSubmitting = false;

function accounts() {
  return secureStore.get('accounts', [{ id: 'default', name: '默认账号' }]);
}

function accountKey(key, id = activeAccount) {
  return id === 'default' && ACCOUNT_KEYS.has(key) ? key : `account:${id}:${key}`;
}

function accountAction(action) {
  const result = accountQueue.then(action);
  accountQueue = result.catch(() => {});
  return result;
}

function enginePartition(id = activeAccount) {
  return id === 'default' ? ENGINE_PARTITION : `${ENGINE_PARTITION}-${id}`;
}

function engineSession(id = activeAccount) { return session.fromPartition(enginePartition(id)); }

function sendToUI(type, data, accountId) {
  if (uiWin && !uiWin.isDestroyed()) uiWin.webContents.send('ui:event', { type, data, accountId });
}

function recordSend(id = activeAccount) {
  const now = new Date();
  const key = accountKey('sendHistory', id);
  const history = { ...secureStore.get(key, {}) };
  const date = localDate(now);
  const hours = (history[date] || Array(24).fill(0)).slice();
  hours[now.getHours()]++;
  history[date] = hours;
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - 6);
  for (const day of Object.keys(history)) {
    if (day < localDate(cutoff)) delete history[day];
  }
  secureStore.set(key, history);
  return history;
}

function localDate(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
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

async function getCookieString(id = activeAccount) {
  const cookies = await engineSession(id).cookies.get({ url: DOUYIN_URL });
  return cookies.map(c => `${c.name}=${c.value}`).join('; ');
}

async function setCookieString(str, id = activeAccount) {
  const list = parseCookies(str);
  if (!list.length) return { ok: false, count: 0, reason: '未解析到有效 cookie' };
  const cookies = engineSession(id).cookies;
  let ok = 0;
  for (const c of list) {
    try {
      await cookies.set({ url: DOUYIN_URL, name: c.name, value: c.value });
      ok++;
    } catch (e) { /* 单个失败忽略 */ }
  }
  await cookies.flushStore();
  return { ok: ok > 0, count: ok };
}

async function clearCookies(id = activeAccount) {
  const s = engineSession(id);
  const cookies = await s.cookies.get({ url: DOUYIN_URL });
  for (const c of cookies) {
    await s.cookies.remove(DOUYIN_URL, c.name);
  }
  await s.cookies.flushStore();
}

// ------------------------------------------------------------------
// 引擎窗口：每账号一个独立实例（各自 session / 各自定时调度，可同时运行）
// ------------------------------------------------------------------
function createEngineWindow(id) {
  const debugEngine = secureStore ? secureStore.get('debugEngine', false) : false;
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: debugEngine,
    title: `抖音续火助手 · 引擎调试窗口（${engineName(id)}）`,
    icon: APP_ICON || undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload-engine.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      partition: enginePartition(id),
    },
  });

  win.webContents.on('did-finish-load', () => injectCore(win, id));
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    // -3 = ERR_ABORTED（正常跳转/重载），忽略
    if (code !== -3) sendToUI('engine-status', { status: 'load-failed', code, desc, url }, id);
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    sendToUI('engine-status', { status: 'crashed', details }, id);
  });
  win.on('closed', () => {
    const entry = engines.get(id);
    if (entry && entry.win === win) engines.delete(id);
    refreshTaskRunningFlag();
  });

  return win;
}

// 自动获取抖音账号昵称：未手动重命名过的账号用昵称做默认名，重命名过则尊重用户命名
async function autoFillAccountName(win, id) {
  try {
    const raw = await win.webContents.executeJavaScript(`(async () => {
      try {
        const r = await fetch('https://www.douyin.com/passport/account/info/v2/?device_platform=webapp', { credentials: 'include', headers: { accept: 'application/json' } });
        const d = await r.json();
        const u = (d && d.data) || {};
        return u.screen_name || u.nickname || u.name || '';
      } catch (e) { return ''; }
    })()`, true);
    const nick = String(raw || '').trim().slice(0, 32);
    if (!nick) return;
    const list = accounts();
    const acc = list.find(account => account.id === id);
    if (!acc || acc.autoNamed === false || acc.name === nick) return;
    secureStore.set('accounts', list.map(account => account.id === id ? { ...account, name: nick } : account));
    sendToUI('account-renamed', { id, name: nick }, id);
    sendToUI('log', { level: 'INFO', msg: `已自动识别账号昵称「${nick}」` }, id);
  } catch (e) { /* 旁路功能：失败静默 */ }
}

async function injectCore(win, id) {  if (!win || win.isDestroyed() || !injectionScript) return;
  const saved = secureStore.get(accountKey('config', id), null);
  const pendingKey = accountKey('pendingConfig', id);
  const pending = secureStore.get(pendingKey, null);
  const settings = JSON.stringify({ saved, pending });
  const seed = `(() => {
    if (location.origin !== ${JSON.stringify(DOUYIN_URL)}) return;
    const { saved, pending } = ${settings};
    const key = '__dfh_gm__:userConfig';
    const existing = localStorage.getItem(key);
    if (pending || (!existing && saved)) {
      localStorage.setItem(key, JSON.stringify({ ...(existing ? JSON.parse(existing) : saved), ...pending }));
      if (pending && Object.hasOwn(pending, 'fireDays')) {
        localStorage.setItem('__dfh_gm__:fireDays', JSON.stringify(pending.fireDays));
      }
    }
  })();`;
  try {
    if (new URL(win.webContents.getURL()).origin !== DOUYIN_URL) return;
    const injected = await win.webContents.executeJavaScript(`if (location.origin === ${JSON.stringify(DOUYIN_URL)}) {\n${seed}\n${injectionScript}\ntrue; }`, true);
    if (!injected || win.isDestroyed()) return;
    if (pending && secureStore.get(pendingKey) === pending) secureStore.del(pendingKey);
    sendToUI('engine-status', { status: 'injected' }, id);
    autoFillAccountName(win, id);
    if (secureStore.get('debugEngine', false)) {
      win.show();
      win.webContents.openDevTools({ mode: 'detach' });
    }
  } catch (e) {
    if (!win.isDestroyed()) sendToUI('engine-status', { status: 'inject-failed', error: String(e) }, id);
  }
}

async function engineCommand(cmd, args, id = activeAccount) {
  const entry = engines.get(id);
  if (!entry || !entry.win || entry.win.isDestroyed()) return { error: '引擎未启动' };
  const argsJson = args === undefined ? 'undefined' : JSON.stringify(args);
  const code = `(window.__dfhCommand && window.__dfhCommand(${JSON.stringify(cmd)}, ${argsJson})) || null`;
  try {
    return await entry.win.webContents.executeJavaScript(code, true);
  } catch (e) {
    return { error: String(e) };
  }
}

function startEngine(id = activeAccount) {
  if (engines.has(id)) return;
  if (!accounts().some(account => account.id === id)) return;
  engineSession(id).setUserAgent(CHROME_UA);
  const win = createEngineWindow(id);
  engines.set(id, { win, taskRunning: false });
  sendToUI('engine-status', { status: 'loading' }, id);
  win.loadURL(CHAT_URL).catch(() => {});
}

function stopEngine(id = activeAccount) {
  const entry = engines.get(id);
  if (entry && entry.win && !entry.win.isDestroyed()) {
    entry.win.destroy();
    engines.delete(id);
  }
  refreshTaskRunningFlag();
  sendToUI('engine-status', { status: 'stopped' }, id);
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
      partition: enginePartition(),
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

  const win = loginWin;
  const id = activeAccount;
  loginWin.on('closed', () => {
    clearInterval(timer);
    clearTimeout(loginLoadWatchdog);
    if (loginView) {
      if (!loginView.webContents.isDestroyed()) loginView.webContents.close();
      loginView = null;
    }
    loginWin = null;
  });

  const timer = setInterval(() => {
    accountAction(async () => {
      if (win !== loginWin || id !== activeAccount) return;
      const str = await getCookieString();
      if (win !== loginWin || !hasLoginCookie(str)) return;
      secureStore.set(accountKey('cookie', id), str);
      sendToUI('login-done', { cookie: str }, id);
      win.close();
      stopEngine(id);
      startEngine(id);
    }).catch(() => {});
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
    title: '抖音续火助手 v5.4.19',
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
  tray.setToolTip('抖音续火助手 v5.4.19');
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
let pendingUpdate = null;              // { version, changelog, url, sha256, source, local }
let updateDeferred = false;            // 用户选了「休息时更新」
let updateIdleTimer = null;
let updateBusy = false;                // 应用内下载+替换进行中，防重入

function updateLog(level, msg) {
  try { sendToUI('log', { level, msg, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) }); } catch (_) { /* 忽略 */ }
  try {
    // 便携版没有控制台，落一行到用户数据目录，方便排查
    fs.appendFileSync(path.join(app.getPath('userData'), 'update-check.log'),
      `[${new Date().toISOString()}] ${level} ${msg}\n`, 'utf8');
  } catch (_) { /* 忽略 */ }
}

function rememberPending(info) {
  // 只记住确实比本地新的版本：本地已升级到同版本后，旧记录绝不能再弹「发现新版本」
  if (!info || !info.version) return;
  try {
    if (!updateCore.isNewer(info.version, app.getVersion())) {
      clearPending();
      return;
    }
  } catch (_) { /* 比较失败按旧记录处理 */ }
  pendingUpdate = info;
  if (secureStore) secureStore.set('pendingUpdate', info);
}

function clearPending() {
  pendingUpdate = null;
  updateDeferred = false;
  clearTimeout(updateIdleTimer);
  if (secureStore) secureStore.del('pendingUpdate');
}

/** 更新进度推给 UI（下载/校验/替换/完成/失败），同步落一行日志 */
function updateProgress(stage, message, extra) {
  sendToUI('update-progress', Object.assign({ stage, message }, extra || {}));
  updateLog(stage === 'error' ? 'WARNING' : 'INFO', message);
}

/** 便携版（electron-builder portable）运行时会把应用解包到 TEMP 执行，
 *  app.getPath('exe') 指向 TEMP 副本而非真实安装位置——替换/下载必须用真实 exe 路径 */
function realExePath() {
  const p = process.env.PORTABLE_EXECUTABLE_FILE;
  try { if (p && fs.existsSync(p)) return p; } catch (_) { /* 忽略 */ }
  return app.getPath('exe');
}

/** 下载目录：优先本软件所在目录；不可写（如装在 Program Files）则退回系统临时目录 */
function pickDownloadDir() {
  const exeDir = path.dirname(realExePath());
  try {
    fs.accessSync(exeDir, fs.constants.W_OK);
    return exeDir;
  } catch (_) {
    return app.getPath('temp');
  }
}

/**
 * 下载安装包到 dest，手动跟随重定向（GitHub Release 直链会 302）。
 * onProgress(received, total) 按 data 块回调。
 */
function downloadUpdateFile(url, dest, onProgress) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err); else resolve(dest);
    };
    const doGet = (u, depth) => {
      if (depth > 5) return done(new Error('重定向过多'));
      let req;
      try {
        // Electron net 模块（Chromium 网络栈）：自动走系统代理——本机有代理时 Node https.get 直连会被墙，这里必须用 net
        req = net.request({ method: 'GET', url: u, redirect: 'follow' });
        req.setHeader('Cache-Control', 'no-cache');
        req.setHeader('User-Agent', 'douyin-fire-helper');
        const respTimer = setTimeout(() => {
          try { req.abort(); } catch (_) { /* 忽略 */ }
          done(new Error('下载超时（60 秒无响应）'));
        }, 60000);
        req.on('response', (res) => {
          clearTimeout(respTimer);
          if (res.statusCode !== 200) {
            return done(new Error(`下载失败 HTTP ${res.statusCode}`));
          }
          const total = Number(res.headers['content-length']) || 0;
          let received = 0;
          // 看门狗：20 秒无字节推进就掐掉本次连接换下一条线路（防止慢滴/假连接卡 0%）
          let stallAt = Date.now();
          let stallMark = 0;
          const watchdog = setInterval(() => {
            if (received > stallMark) { stallMark = received; stallAt = Date.now(); return; }
            if (Date.now() - stallAt > 20000) {
              try { req.abort(); } catch (_) { /* 忽略 */ }
            }
          }, 5000);
          const clearWatchdog = () => { try { clearInterval(watchdog); } catch (_) { /* 忽略 */ } };
          const out = fs.createWriteStream(dest);
          // onProgress 返回 false 表示外部要求中止本次下载
          res.on('data', (c) => {
            received += c.length;
            try {
              if (onProgress(received, total) === false) {
                try { req.abort(); } catch (_) { /* 忽略 */ }
              }
            } catch (_) { /* 忽略 */ }
          });
          // 必须把响应体写入文件：只计数不写盘会让文件 0 字节且写流永不结束（进度停在 100% 卡死）
          res.pipe(out);
          res.on('error', (e) => { clearWatchdog(); try { out.destroy(); } catch (_) { /* 忽略 */ } done(e); });
          res.on('end', () => {
            if (total > 0 && received < total) {
              clearWatchdog();
              try { out.destroy(); } catch (_) { /* 忽略 */ }
              return done(new Error(`下载不完整（${received}/${total} 字节）`));
            }
            out.end();
          });
          out.on('error', (e) => { clearWatchdog(); done(e); });
          out.on('finish', () => { clearWatchdog(); out.close(() => done(null)); });
        });
        req.on('error', (e) => { clearTimeout(respTimer); clearWatchdog(); try { out.destroy(); } catch (_) { /* 忽略 */ } done(e); });
        req.end();
      } catch (e) {
        return done(e);
      }
    };
    doGet(url, 0);
  });
}

/** GitHub 直链 + 国内加速镜像前缀 + Gitee Release 保底直链（镜像只转发 URL，内容仍由 sha256 兜底） */
const MIRROR_PREFIXES = ['', 'https://gh-proxy.com/'];
// Gitee 保底：release 资产由 Actions（sync-release.yml）自动镜像，国内直连不超时
const GITEE_RELEASE_BASE = 'https://gitee.com/ikee002/Douyin_FireHelper/releases/download';
function buildMirrorUrls(url) {
  if (!/github\.com|githubusercontent\.com/.test(url)) return [url];
  const urls = MIRROR_PREFIXES.map(p => p + url);
  const m = url.match(/\/releases\/download\/(v[^/]+)\/([^/]+)$/);
  if (m) urls.push(`${GITEE_RELEASE_BASE}/${m[1]}/${m[2]}`);
  return urls;
}

/** 删除下载临时文件：写流刚 destroy 时句柄可能尚未释放（Windows EBUSY/EPERM），带重试 */
async function safeUnlink(p, tries = 6) {
  for (let i = 0; i < tries; i++) {
    try { fs.unlinkSync(p); return true; } catch (e) {
      if (e && e.code === 'ENOENT') return true;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  return false;
}

/**
 * 节点测速：对线路发 128KB Range 探测请求，测「连上并拿到 128KB」的耗时。
 * 返回毫秒；失败/超时返回 Infinity（不影响其他线路测速）。
 * 只拉 128KB 就断开，避免测速阶段消耗完整安装包的流量。
 */
function probeNodeSpeed(url, depth = 0) {
  return new Promise((resolve) => {
    let settled = false;
    const startedAt = Date.now();
    const finish = (ms) => { if (!settled) { settled = true; resolve(ms); } };
    if (depth > 5) return finish(Infinity);
    let req;
    try {
      // 同样走 Electron net（系统代理）；redirect: follow 自动跟随 302，不再手动递归
      req = net.request({ method: 'GET', url, redirect: 'follow' });
      req.setHeader('Cache-Control', 'no-cache');
      req.setHeader('User-Agent', 'douyin-fire-helper');
      req.setHeader('Range', 'bytes=0-131071');
      const timer = setTimeout(() => { try { req.abort(); } catch (_) { /* 忽略 */ } finish(Infinity); }, 6000);
      req.on('response', (res) => {
        if (res.statusCode !== 200 && res.statusCode !== 206) {
          clearTimeout(timer);
          return finish(Infinity);
        }
        let received = 0;
        res.on('data', (c) => {
          received += c.length;
          if (received >= 131072) {
            clearTimeout(timer);
            try { req.abort(); } catch (_) { /* 忽略 */ }
            finish(Date.now() - startedAt);
          }
        });
        res.on('end', () => { clearTimeout(timer); finish(Date.now() - startedAt); });
        res.on('error', () => { clearTimeout(timer); finish(Infinity); });
      });
      req.on('error', () => { clearTimeout(timer); finish(Infinity); });
      req.end();
    } catch (_) {
      finish(Infinity);
    }
  });
}

/** 下载中止标志：「取消下载」时置位，当前线路立即中断，applyUpdate 复位 */
const updateAbort = { cancelled: false };

/**
 * 便携版更新流程（先选节点、再下载、完成后替换重启）：
 *   1) probe 阶段：并发测速所有线路（128KB 探测），按耗时排序；
 *   2) 从最快的线路开始单线完整下载（不占三倍带宽），失败自动切下一条；
 *   3) sha256 整包校验；
 *   4) 独立 PowerShell 助手等本进程退出后替换 exe 并重启（旧 exe 先改名 .old
 *      兜底回滚，替换成功后删除）；软件不在桌面时顺带建桌面快捷方式。
 */
/** 清单偶发是旧占位态（url=发布页）：按固定资产名推导直链，仍然应用内下载，绝不跳浏览器；
 *  此时 sha256 是旧版本残留值不可信，置空让校验逻辑跳过（GitHub 直链 + TLS 已可信） */
function normalizeUpdateUrl(info) {
  if (!info.url || /\/releases\/download\//.test(info.url)) return info;
  return {
    ...info,
    url: `https://github.com/zk26/Douyin_FireHelper/releases/download/v${info.version}/DouyinFireHelper.exe`,
    sha256: '',
  };
}

async function downloadWithBestNode(url, tmpFile, sha256, onProgress) {
  const routes = buildMirrorUrls(url);
  // 清掉上次失败残留的临时文件（可能被旧写流锁住，删不掉就直接复用覆盖）
  await safeUnlink(tmpFile);

  updateProgress('probe', '正在选择最快下载节点…');
  const speeds = await Promise.all(routes.map(u => probeNodeSpeed(u)));
  const probeReport = routes
    .map((u, i) => `线路${i + 1} ${speeds[i] === Infinity ? '不可用' : speeds[i] + 'ms'}`)
    .join('，');
  // 全部测速失败（如镜像不支持 Range）：按原顺序逐条兜底尝试
  let order = speeds
    .map((ms, i) => ({ ms, i }))
    .filter(x => x.ms !== Infinity)
    .sort((a, b) => a.ms - b.ms)
    .map(x => x.i);
  const allProbed = order.length > 0;
  if (!allProbed) order = routes.map((_, i) => i);
  updateLog('INFO', `节点测速: ${probeReport}，${allProbed ? `选用线路 ${order[0] + 1}` : '测速不可用，按默认顺序尝试'}`);

  // 按测速结果依次单线下载，失败自动切下一条线路
  let lastErr = null;
  for (const idx of order) {
    if (updateAbort.cancelled) return Promise.reject(new Error('已取消下载'));
    try {
      updateProgress('download', `正在从最快节点下载 v${pendingUpdate?.version || ''}… 0%`);
      await downloadUpdateFile(routes[idx], tmpFile, (received, total) => {
        if (updateAbort.cancelled) return false; // 中止本次下载
        const percent = total ? Math.min(100, Math.round((received * 100) / total)) : 0;
        try { onProgress(received, total); } catch (_) { /* 忽略 */ }
        void percent;
      });
      // 整包 sha256 校验（镜像可能被篡改/截断，校验不过则换线重下）
      if (sha256) {
        const hash = crypto.createHash('sha256').update(fs.readFileSync(tmpFile)).digest('hex');
        if (hash !== String(sha256).toLowerCase()) {
          await safeUnlink(tmpFile);
          lastErr = new Error('安装包校验失败（sha256 不匹配）');
          updateLog('WARNING', `线路 ${idx + 1} 校验未通过，切换下一条线路`);
          continue;
        }
      }
      return { routeIndex: idx };
    } catch (e) {
      lastErr = e;
      await safeUnlink(tmpFile);
      if (updateAbort.cancelled) return Promise.reject(new Error('已取消下载'));
      updateLog('WARNING', `线路 ${idx + 1} 下载失败：${(e && e.message) || e}，切换下一条线路`);
    }
  }
  throw lastErr || new Error('所有下载线路均失败，请检查网络');
}

/** PowerShell 单引号字符串转义 */
const psStr = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * 生成替换期间的「正在更新」置顶提示弹窗脚本（独立 powershell 进程运行）。
 * 应用退出到新版重启之间有一段无界面的空档，用户容易以为程序崩了；
 * 弹窗由替换脚本在启动时拉起、替换结束（成功或失败）时关闭，
 * 另有 120 秒自动关闭兜底，任何一侧意外都不会让窗口常驻。
 * WinForms 全部先算进变量再赋值，规避 PS5.1 参数集解析坑。
 */
function buildPopupScript() {
  return [
    "Add-Type -AssemblyName System.Windows.Forms",
    "Add-Type -AssemblyName System.Drawing",
    "$f = New-Object System.Windows.Forms.Form",
    "$f.Text = '正在更新'",
    "$f.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedDialog",
    "$f.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen",
    "$f.TopMost = $true",
    "$f.ControlBox = $false",
    "$f.MinimizeBox = $false",
    "$f.MaximizeBox = $false",
    "$f.Width = 380",
    "$f.Height = 150",
    "$lbl = New-Object System.Windows.Forms.Label",
    "$lbl.Text = \"正在更新抖音续火助手，请稍候…`n正在替换文件，不要着急，马上就好\"",
    "$lbl.ForeColor = [System.Drawing.Color]::FromArgb(60, 60, 60)",
    "$lbl.Dock = [System.Windows.Forms.DockStyle]::Fill",
    "$lbl.TextAlign = [System.Drawing.ContentAlignment]::MiddleCenter",
    "$lbl.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 10.5)",
    "$f.Controls.Add($lbl)",
    "$t = New-Object System.Windows.Forms.Timer",
    "$t.Interval = 120000",
    "$t.Add_Tick({ $f.Close() })",
    "$t.Start()",
    "[System.Windows.Forms.Application]::Run($f)",
  ].join('\n');
}

/**
 * 生成「等进程退出 → 换新 exe →（按需）建桌面快捷方式 → 重启」的独立 PowerShell 脚本。
 * 用 -EncodedCommand（UTF-16LE base64）执行，避免中文路径的批处理编码问题。
 * 替换用 Move-Item 两步走（旧 exe 先挪成 .old 备份、新 exe 挪进来）。
 * 本机 PS5.1 实测三类坑，脚本已全部规避：
 *   1) Rename-Item -LiteralPath + 变量/表达式 -NewName → 参数集解析失败；
 *   2) Split-Path -LiteralPath（任何用法）→ 参数集解析失败，路径拆分一律用 [System.IO.Path]；
 *   3) cmdlet 参数值内联括号表达式 → 同类参数集失败，必须先算进变量。
 * 步骤全程写日志到 %TEMP%\DouyinFireHelper-swap.log，失败可追溯；
 * 旧 exe 备份（.old）只在替换成功后才删除，任何一步失败都会保留回滚能力。
 */
function buildSwapScript(exePath, tmpFile, shortcutPath) {
  const logPath = path.join(app.getPath('temp'), 'DouyinFireHelper-swap.log');
  const popupB64 = Buffer.from(buildPopupScript(), 'utf16le').toString('base64');
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    `function Log($m) { try { Add-Content -LiteralPath ${psStr(logPath)} -Value ('[' + (Get-Date -Format 'HH:mm:ss') + '] ' + $m) } catch {} }`,
    'Log "start"',
    // 「正在更新」弹窗：应用退出到新版重启的空档里给用户明确反馈（120 秒自动关闭兜底）
    `$popupB64 = '${popupB64}'`,
    "function ClosePopup { if ($popup) { try { Stop-Process -Id $popup.Id -Force -ErrorAction SilentlyContinue } catch {} } }",
    "$pargs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', $popupB64)",
    'try { $popup = Start-Process powershell.exe -ArgumentList $pargs -PassThru } catch { $popup = $null; Log "popup failed" }',
    `try { Wait-Process -Id ${process.pid} -Timeout 120 -ErrorAction SilentlyContinue } catch {}`,
    `$exe = ${psStr(exePath)}`,
    `$new = ${psStr(tmpFile)}`,
    '$old = $exe + \'.old\'',
    '$workdir = [System.IO.Path]::GetDirectoryName($exe)',
    // 1. 旧 exe 挪成 .old 备份（重试 60 次 × 500ms）；仅当 exe 本体还在时才清理历史残留 .old
    '$renamed = $false',
    'for ($i = 0; $i -lt 60 -and -not $renamed; $i++) {',
    '  try { Move-Item -LiteralPath $exe -Destination $old -Force; $renamed = $true }',
    '  catch {',
    '    if ((Test-Path -LiteralPath $old) -and (Test-Path -LiteralPath $exe)) { try { Remove-Item -LiteralPath $old -Force } catch {} }',
    '    Start-Sleep -Milliseconds 500',
    '  }',
    '}',
    'if (-not $renamed) { Log "move-old failed"; ClosePopup; exit 1 }',
    // 2. 新 exe 挪进来（重试）；失败则回滚旧 exe
    '$moved = $false',
    'for ($i = 0; $i -lt 60 -and -not $moved; $i++) {',
    '  try { Move-Item -LiteralPath $new -Destination $exe -Force; $moved = $true }',
    '  catch { Start-Sleep -Milliseconds 500 }',
    '}',
    'if (-not $moved) { Log "move-new failed, rollback"; try { Move-Item -LiteralPath $old -Destination $exe -Force } catch {}; ClosePopup; exit 1 }',
    'Log "swapped"',
    // 3. 替换成功才删除旧备份
    'try { Remove-Item -LiteralPath $old -Force -ErrorAction SilentlyContinue } catch {}',
  ];
  if (shortcutPath) {
    lines.push('try {',
      '  $ws = New-Object -ComObject WScript.Shell',
      `  $lnk = $ws.CreateShortcut(${psStr(shortcutPath)})`,
      '  $lnk.TargetPath = $exe',
      '  $lnk.WorkingDirectory = $workdir',
      '  $lnk.IconLocation = $exe + \',0\'',
      '  $lnk.Save()',
      '} catch {}');
  }
  lines.push(
    // PS5.1 下 Start-Process 的参数值不能内联括号表达式（参数集解析失败），必须先算进变量；
    // 路径拆分用已算好的 $workdir（Split-Path -LiteralPath 在本机 PS5.1 参数集解析失败，禁用）
    'try { Start-Process -FilePath $exe -WorkingDirectory $workdir; Log "relaunched" } catch { Log ("relaunch failed: " + $_.Exception.Message) }',
    'ClosePopup',
    'Log "done"',
  );
  return lines.join('\n');
}

/**
 * 真正执行更新（应用内直更，不再打开浏览器）：
 *   节点测速选最快线路 → 单线下载 → sha256 校验 → 独立 PowerShell 助手
 *   等本进程退出后替换 exe 并重启；软件不在桌面时顺带在桌面创建快捷方式。
 * 便携版处理：新 exe 直接顶替旧 exe 原路径（.old 仅作回滚兜底，成功后即删），
 * 重启后由启动逻辑识别 pendingUpdateVersion 弹「已升级」提示。
 */
async function applyUpdate(reason) {
  const info = pendingUpdate;
  if (!info || !info.url) return false;
  if (updateBusy) return false;
  updateBusy = true;
  updateDeferred = false;
  clearTimeout(updateIdleTimer);
  updateAbort.cancelled = false;
  try {
    const exePath = realExePath();
    const exeDir = path.dirname(exePath);
    const dir = pickDownloadDir();
    const tmpFile = path.join(dir, `${path.basename(exePath)}.下载中.tmp`);

    // 下载完成（含节点选择 + 校验）后才开始替换
    await downloadWithBestNode(info.url, tmpFile, info.sha256, (received, total) => {
      const percent = total ? Math.min(100, Math.round((received * 100) / total)) : 0;
      sendToUI('update-progress', {
        stage: 'download', message: `正在下载 v${info.version}… ${percent}%`,
        received, total, percent,
      });
    });

    updateProgress('verify', '安装包就绪，准备替换…');

    // 快捷方式策略：软件已放在桌面 → 不用任何后续步骤；
    // 放在别处 → 帮用户在桌面建一个快捷方式，更新后直接能找到
    let shortcutPath = null;
    try {
      const desktop = path.resolve(app.getPath('desktop'));
      const onDesktop = path.resolve(exeDir).toLowerCase() === desktop.toLowerCase();
      if (!onDesktop) shortcutPath = path.join(desktop, '抖音续火助手.lnk');
    } catch (_) { /* 拿不到桌面路径就跳过 */ }

    // 记录目标版本：重启后启动逻辑检测到版本一致时弹「已升级」提示
    try { if (secureStore) secureStore.set('pendingUpdateVersion', info.version); } catch (_) { /* 忽略 */ }

    const script = buildSwapScript(exePath, tmpFile, shortcutPath);
    // EncodedCommand 版本在部分机器上被杀软按「隐藏的编码 PowerShell」启发式静默拦截
    // （进程都不启动，swap.log 里只有 electron 下发标记没有 "start"）。
    // 改为脚本落盘 .ps1 + -File 执行：内容可见可审计，拦截概率大幅降低，
    // 中文路径问题不受影响（脚本体为纯 ASCII，弹窗文案走 base64 内嵌）
    const ps1Path = path.join(app.getPath('temp'), 'DouyinFireHelper-swap.ps1');
    try {
      fs.writeFileSync(ps1Path, script, 'utf8');
      try {
        fs.appendFileSync(path.join(app.getPath('temp'), 'DouyinFireHelper-swap.log'),
          `[${new Date().toTimeString().slice(0, 8)}] [electron] swap 脚本已写入 ${ps1Path} (${path.basename(exePath)})\n`);
      } catch (_) { /* 忽略 */ }
    } catch (e) {
      updateLog('WARNING', `替换脚本写入失败：${e.message}`);
    }
    // 本机实测两类坑（Node spawn powershell.exe）：
    //   1) detached: true → PS 拿不到控制台，进程静默不执行任何脚本（换了 stdio/管道都一样）；
    //   2) 不 detached → 子进程被父进程退出带走，替换脚本跑不完。
    // 解法：cmd /c start 中转，让 PS 以独立新控制台启动——既执行又跨父进程退出存活。
    // 注意 spawn().unref() 返回 undefined，不能链式接 .on()。
    const ps = spawn('cmd.exe',
      ['/c', 'start', '"DFH"', '/min', 'powershell.exe',
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1Path],
      { stdio: 'ignore', windowsHide: false });
    ps.on('error', (e) => {
      try {
        fs.appendFileSync(path.join(app.getPath('temp'), 'DouyinFireHelper-swap.log'),
          `[${new Date().toTimeString().slice(0, 8)}] [electron] powershell 启动失败: ${e.message}\n`);
      } catch (_) { /* 忽略 */ }
    });

    updateProgress('install', '下载完成，正在替换程序文件，稍后自动重启…');
    updateLog('INFO', `v${info.version} 已下载并开始替换（${reason}）`);
    // 替换期间的明确提示：退出前 Electron 弹一次（新版启动后 swap 脚本里的
    // 置顶弹窗会接力显示，直到替换完成自动关闭）
    try {
      dialog.showMessageBox({
        type: 'info', title: '正在更新', buttons: [],
        message: `v${info.version} 已下载完成，正在替换程序文件…`,
        detail: '请稍候，完成后将自动重启，期间请勿进行其他操作。',
      });
    } catch (_) { /* 弹窗失败不影响替换 */ }
    sendToUI('update-applied', { version: info.version, reason });
    clearPending();
    // 给渲染层一点时间展示「正在替换」，随后退出；2 秒兜底强制退出
    setTimeout(() => { try { app.quit(); } catch (_) { /* 忽略 */ } }, 400);
    setTimeout(() => { try { app.exit(0); } catch (_) { /* 忽略 */ } }, 2500);
    return true;
  } catch (e) {
    // 下载/校验失败：所有站内线路都走不通时，引导用户去 GitHub 官网手动下载
    const officialUrl = 'https://github.com/zk26/Douyin_FireHelper/releases/latest';
    updateProgress('error', `更新失败：${(e && e.message) || '未知错误'}（旧版本未受影响，可稍后重试）`);
    sendToUI('update-failed', { url: officialUrl, version: info.version });
    updateBusy = false;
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
    const info = normalizeUpdateUrl({
      version: r.remote,
      local: localVersion,
      changelog: r.latest.changelog || '',
      url: (r.latest.windows && r.latest.windows.url) || '',
      sha256: (r.latest.windows && r.latest.windows.sha256) || '',
      source: r.source,
    });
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
function hasLoginCookie(str) {
  return parseCookies(str).some(cookie => cookie.name === 'sessionid' && cookie.value);
}

async function restoreCookie(id = activeAccount) {
  const saved = secureStore.get(accountKey('cookie', id), '');
  if (saved && !hasLoginCookie(await getCookieString(id))) await setCookieString(saved, id);
}

async function getAccountState() {
  const { id, name } = accounts().find(account => account.id === activeAccount);
  const cookie = await getCookieString(id);
  // 每个账号带上自己的登录/引擎状态，账号页多卡片与任务页分项按此渲染
  const accountsInfo = accounts().map(account => {
    const saved = account.id === activeAccount ? cookie : secureStore.get(accountKey('cookie', account.id), '');
    const cfg = account.id === activeAccount ? secureStore.get(accountKey('config'), null) : secureStore.get(accountKey('config', account.id), null);
    return {
      id: account.id, name: account.name, cookie: saved, loggedIn: hasLoginCookie(saved),
      engineRunning: engines.has(account.id),
      targets: String((cfg && cfg.targetUsernames) || '').split('\n').map(s => s.trim()).filter(Boolean),
    };
  });
  return {
    accounts: accountsInfo, id, name, cookie, loggedIn: hasLoginCookie(cookie),
    engineRunning: engines.has(id),
    config: secureStore.get(accountKey('config'), null),
    sendHistory: secureStore.get(accountKey('sendHistory'), {}),
    lastTargetCount: secureStore.get(accountKey('lastTargetCount'), null),
    interruptedTask: secureStore.get(accountKey('interruptedTask'), false),
    version: app.getVersion(), update: pendingUpdate,
  };
}

const accountBusy = () => engineTaskRunning || taskSubmitting || !!loginWin;
const busyResult = () => ({ error: '请先结束当前任务或关闭登录窗口' });

ipcMain.handle('get-state', () => accountAction(getAccountState));
ipcMain.handle('account-change', (_e, action, value) => accountAction(async () => {
  const payload = value && typeof value === 'object' ? value : null;
  const rawName = payload ? payload.name : value;
  const name = typeof rawName === 'string' ? rawName.trim().slice(0, 32) : '';
  const targetId = payload ? payload.id : (typeof value === 'string' ? value : null);
  let list = accounts();

  if (action === 'rename') {
    if (!name || !targetId || !list.some(account => account.id === targetId)) return { error: '请填写账号名称' };
    // 手动重命名后，不再被自动识别的昵称覆盖
    secureStore.set('accounts', list.map(account => account.id === targetId ? { ...account, name, autoNamed: false } : account));
    return getAccountState();
  }
  if (action === 'add') {
    if (accountBusy()) return busyResult();
    // 不用用户填写名字：先占位，登录引擎就绪后自动用抖音昵称命名
    const used = new Set(list.map(account => account.name));
    let name2 = '新账号';
    for (let i = 2; used.has(name2); i++) name2 = `新账号${i}`;
    secureStore.set('accounts', [...list, { id: randomUUID(), name: name2, autoNamed: true }]);
    return getAccountState();
  }
  if (action === 'remove') {
    if (!targetId || list.length <= 1 || !list.some(account => account.id === targetId)) return { error: '至少保留一个账号' };
    if (targetId === activeAccount && accountBusy()) return busyResult();
    stopEngine(targetId);
    await engineSession(targetId).clearStorageData();
    for (const key of [...ACCOUNT_KEYS, 'pendingConfig', 'sendHistory']) secureStore.del(accountKey(key, targetId));
    list = list.filter(account => account.id !== targetId);
    secureStore.set('accounts', list);
    if (targetId === activeAccount) {
      activeAccount = list[0].id;
      secureStore.set('activeAccount', activeAccount);
      await restoreCookie(activeAccount);
    }
    return getAccountState();
  }
  if (action === 'select') {
    const next = list.find(account => account.id === targetId);
    if (!next) return { error: '账号不存在' };
    if (next.id !== activeAccount) {
      // 各账号引擎独立常驻，切换只换 UI 上下文，不打断其他账号的定时任务
      activeAccount = next.id;
      secureStore.set('activeAccount', activeAccount);
    }
    return getAccountState();
  }
  return { error: '未知操作' };
}));
ipcMain.handle('save-cookie', (_e, str, id) => accountAction(async () => {
  const target = id || activeAccount;
  if (target !== activeAccount) {
    // 非当前账号：只写入加密存储 + 拉起该账号自己的引擎，不影响当前账号
    const list = parseCookies(str);
    const ok = hasLoginCookie(str);
    if (ok) {
      secureStore.set(accountKey('cookie', target), list.map(c => `${c.name}=${c.value}`).join('; '));
      if (secureStore.get('autoStartEngine', true)) startEngine(target);
    }
    return { ok, count: list.length, loggedIn: ok };
  }
  if (accountBusy()) return busyResult();
  const r = await setCookieString(str, target);
  if (r.ok) {
    secureStore.set(accountKey('cookie', target), await getCookieString(target));
    if (hasLoginCookie(await getCookieString(target)) && secureStore.get('autoStartEngine', true)) {
      stopEngine(target);
      startEngine(target);
    }
  }
  return { ...r, loggedIn: hasLoginCookie(await getCookieString(target)) };
}));
ipcMain.handle('get-cookie', () => accountAction(getCookieString));
ipcMain.handle('clear-cookie', (_e, id, reset) => accountAction(async () => {
  const target = id || activeAccount;
  if (target !== activeAccount) {
    // 非当前账号：删除凭证并停掉该账号引擎
    stopEngine(target);
    secureStore.del(accountKey('cookie', target));
    return getAccountState();
  }
  if (accountBusy()) return busyResult();
  stopEngine(target);
  if (reset) {
    await engineSession(target).clearStorageData();
    for (const key of [...ACCOUNT_KEYS, 'pendingConfig', 'sendHistory']) secureStore.del(accountKey(key, target));
  } else {
    await clearCookies(target);
    secureStore.del(accountKey('cookie', target));
  }
  return getAccountState();
}));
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
ipcMain.handle('start-login', (_e, id) => accountAction(() => {
  if (id !== activeAccount || engineTaskRunning || taskSubmitting) return busyResult();
  startLogin();
  return { ok: true };
}));
ipcMain.handle('finish-login', () => accountAction(getCookieString));
ipcMain.handle('start-engine', (_e, id) => accountAction(() => startEngine(id)));
ipcMain.handle('stop-engine', (_e, id) => accountAction(() => stopEngine(id)));
ipcMain.handle('engine-command', async (_e, cmd, args, id) => {
  const target = id || activeAccount;
  // 发送任务只允许当前账号；查询类命令（getUserList 等）任意账号引擎均可
  if (cmd === 'start' && target !== activeAccount) return { error: '仅当前账号可启动发送任务' };
  if (cmd === 'start') {
    if (taskSubmitting) return busyResult();
    taskSubmitting = true;
    try {
      // 发送前把尚未同步进引擎的配置补推一次（补加好友等场景：保存时的实时
      // setConfig 可能因引擎忙/页面跳转/未就绪而静默失败，导致引擎还拿着旧名单，
      // 「立即发送」直接走「全部已发送」分支——用户补加的人永远发不出去）
      const pendingKey = accountKey('pendingConfig', target);
      const pending = secureStore.get(pendingKey, null);
      if (pending) {
        const synced = (await engineCommand('setConfig', pending, target)) === true;
        if (synced && secureStore.get(pendingKey) === pending) secureStore.del(pendingKey);
        sendToUI('log', {
          level: synced ? 'INFO' : 'WARNING',
          msg: synced ? '发送前已同步最新配置到引擎' : '发送前配置同步失败，引擎可能持有旧名单',
          time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        }, target);
      }
      return await engineCommand(cmd, args, target);
    } finally { taskSubmitting = false; }
  }
  return engineCommand(cmd, args, target);
});
ipcMain.handle('save-account-config', (_e, id, patch) => accountAction(async () => {
  const target = id || activeAccount;
  const key = accountKey('config', target);
  const pendingKey = accountKey('pendingConfig', target);
  const pending = { ...secureStore.get(pendingKey, null), ...patch };
  secureStore.set(key, { ...secureStore.get(key, null), ...patch });
  secureStore.set(pendingKey, pending);
  // 引擎只绑定当前账号：非当前账号仅落盘，待其成为当前账号启动引擎时生效
  if (target !== activeAccount) return { ok: true, synced: false };
  const result = await engineCommand('setConfig', pending, target);
  const synced = result === true;
  if (synced && secureStore.get(pendingKey) === pending) secureStore.del(pendingKey);
  return { ok: true, synced };
}));
ipcMain.handle('store-get', (_e, key, id) => secureStore.get(ACCOUNT_KEYS.has(key) ? accountKey(key, id) : key, null));
ipcMain.handle('store-set', (_e, key, value, id) => {
  if (ACCOUNT_KEYS.has(key) && id !== activeAccount) return false;
  return secureStore.set(ACCOUNT_KEYS.has(key) ? accountKey(key, id) : key, value);
});
ipcMain.handle('set-debug-mode', (_e, enabled) => {
  const value = !!enabled;
  if (secureStore) secureStore.set('debugEngine', value);
  for (const [, entry] of engines) {
    if (!entry.win || entry.win.isDestroyed()) continue;
    if (value) {
      entry.win.show();
      entry.win.webContents.openDevTools({ mode: 'detach' });
    } else {
      entry.win.webContents.closeDevTools();
      entry.win.hide();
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

// 引擎窗口事件 → 按窗口找到所属账号，校验后转发给 UI
const ALLOWED_ENGINE_EVENTS = new Set(['ready', 'log', 'state', 'sent', 'failed', 'done', 'error', 'store', 'notification', 'pressEnter']);
ipcMain.on('engine:event', async (event, payload) => {
  const entryId = [...engines].find(([, entry]) => entry.win && !entry.win.isDestroyed() && entry.win.webContents === event.sender)?.[0];
  if (!entryId) return;
  const entry = engines.get(entryId);
  if (event.senderFrame !== event.sender.mainFrame || !event.senderFrame.url.startsWith(`${DOUYIN_URL}/`)) return;
  const { ev, json } = payload || {};
  if (!ALLOWED_ENGINE_EVENTS.has(ev) || typeof json !== 'string' || json.length > 20000) return;
  if (ev === 'pressEnter') {
    if (entry.win && !entry.win.isDestroyed()) {
      const debugEngine = secureStore ? secureStore.get('debugEngine', false) : false;
      const wc = entry.win.webContents;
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
        entry.win.show();
        entry.win.focus();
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

  if (ev === 'sent') data = { ...data, sendHistory: recordSend(entryId) };
  if (ev === 'ready' && data?.config && !secureStore.get(accountKey('pendingConfig', entryId), null)) {
    secureStore.set(accountKey('config', entryId), data.config);
  }
  if (ev === 'store' && data?.key === 'userConfig' && data.value && !secureStore.get(accountKey('pendingConfig', entryId), null)) {
    secureStore.set(accountKey('config', entryId), data.value);
  }
  if (ev === 'ready') entry.taskRunning = !!(data && ['SearchingUser', 'SendMessage'].includes(data.state));
  if (ev === 'state') entry.taskRunning = !!(data && ['SearchingUser', 'SendMessage'].includes(data.to));
  if (ev === 'done') entry.taskRunning = false;
  refreshTaskRunningFlag();

  // 「全部完成通知」模式：任务成功收尾时由主进程发系统通知
  if (ev === 'done' && data && data.status === 'success' && secureStore.get('notifyMode', 'all') === 'done') {
    try {
      new Notification({ title: '抖音续火助手', body: `「${engineName(entryId)}」今日续火全部完成`, silent: false }).show();
    } catch (err) { /* ignore */ }
  }

  // 「休息时更新」：开跑就暂停空闲计时，跑完立刻更新
  if (engineTaskRunning && updateDeferred) clearTimeout(updateIdleTimer);
  if (ev === 'done' && !engineTaskRunning && updateDeferred && pendingUpdate) applyUpdate('续火任务已完成');

  if (ev === 'notification') {
    // 通知模式：none=不通知 / done=仅全部完成 / all=每次成功发送（默认，沿用原行为）
    const mode = secureStore.get('notifyMode', 'all');
    if (mode === 'all') {
      const now = Date.now();
      if (now - lastNotificationAt < 10000) return;
      lastNotificationAt = now;
      try {
        new Notification({ title: String(data.title || '抖音续火助手').slice(0, 64), body: String(data.text || '').slice(0, 200), silent: false }).show();
      } catch (err) { /* ignore */ }
    }
  }
  sendToUI(ev, data, entryId);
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
      const info = normalizeUpdateUrl({
        version: r.remote,
        local: localVersion,
        changelog: r.latest.changelog || '',
        url: (r.latest.windows && r.latest.windows.url) || '',
        sha256: (r.latest.windows && r.latest.windows.sha256) || '',
        source: r.source,
      });
      if (r.isNewer && info.url) rememberPending(info);
      return { ok: true, isNewer: !!r.isNewer, ...info };
    } catch (_) {
      return { ok: false };
    }
  });

  ipcMain.handle('open-external', async (_e, url) => {
    // shell.openExternal 内部白名单会拦非 douyin 链接；这里只放行本项目 GitHub 发布页
    try {
      const u = new URL(String(url));
      if (u.hostname === 'github.com' && u.pathname.startsWith('/zk26/Douyin_FireHelper/')) {
        await shell.openExternal(u.href);
        return { ok: true };
      }
    } catch (_) { /* fallthrough */ }
    return { ok: false };
  });

  ipcMain.handle('update-action', async (_e, action) => {
    if (action === 'now') {
      if (!pendingUpdate || !pendingUpdate.url) return { ok: false, reason: 'no-pending' };
      // 应用内下载异步进行，进度经 'update-progress' 事件推给渲染层
      applyUpdate('用户选择现在更新');
      return { ok: true, started: true };
    }
    if (action === 'later') return { ok: scheduleDeferredUpdate() };
    if (action === 'cancel-download') { updateAbort.cancelled = true; return { ok: true }; }
    if (action === 'cancel') return { ok: true };
    return { ok: false };
  });


  app.whenReady().then(async () => {
    secureStore = createStore(app.getPath('userData'));
    // 上次已发现但没处理的更新（用户点了取消/休息时更新）：重启后依然能在底栏找回
    const savedPending = secureStore.get('pendingUpdate', null);
    if (savedPending && savedPending.version && savedPending.url) rememberPending(savedPending);
    // 刚完成过自更新：应用版本已等于替换前记录的目标版本 → 弹「已升级」提示并清除标记
    const upgradedVersion = secureStore.get('pendingUpdateVersion', '');
    if (upgradedVersion) {
      secureStore.set('pendingUpdateVersion', '');
      if (upgradedVersion === app.getVersion()) {
        updateLog('INFO', `升级完成：当前 v${upgradedVersion}`);
        setTimeout(() => sendToUI('upgrade-done', { version: upgradedVersion }), 1800);
      } else {
        updateLog('WARNING', `升级标记异常：期望 v${upgradedVersion}，实际 v${app.getVersion()}（可能回滚了旧版）`);
      }
    }
    const savedAccount = secureStore.get('activeAccount', 'default');
    activeAccount = (accounts().find(account => account.id === savedAccount) || accounts()[0]).id;
    // 为所有已登录账号拉起引擎：各账号定时任务独立运行，同一时间点都会发送
    const autoStart = secureStore.get('autoStartEngine', true);
    for (const account of accounts()) {
      if (hasLoginCookie(secureStore.get(accountKey('cookie', account.id), ''))) {
        await restoreCookie(account.id);
        if (autoStart) startEngine(account.id);
      }
    }
    createUIWindow();
    createTray();
    setTimeout(() => { runUpdateCheck(); }, 4000);
  });

  // 关闭所有窗口不退出（托盘控制退出）
  app.on('window-all-closed', () => { /* 保持后台运行 */ });

  app.on('before-quit', () => { app.isQuitting = true; });
}
