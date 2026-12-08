'use strict';

/* 抖音续火助手 · 控制面板逻辑 */

const $ = id => document.getElementById(id);
const els = {
  engineStatus: $('engineStatus'),
  engineStatusText: $('engineStatusText'),
  cookieInput: $('cookieInput'),
  cookieState: $('cookieState'),
  userCheckList: $('userCheckList'),
  userCount: $('userCount'),
  userManualInput: $('userManualInput'),
  cfgSendTime: $('cfgSendTime'),
  cfgFireDays: $('cfgFireDays'),
  cfgMaxRetry: $('cfgMaxRetry'),
  cfgMessage: $('cfgMessage'),
  cfgReignite: $('cfgReignite'),
  cfgExpiring: $('cfgExpiring'),
  cfgModeSequential: $('cfgModeSequential'),
  cfgModeRandom: $('cfgModeRandom'),
  cfgAutoSend: $('cfgAutoSend'),
  statProgress: $('statProgress'),
  statState: $('statState'),
  statFireDays: $('statFireDays'),
  nextTimeText: $('nextTimeText'),
  countdownText: $('countdownText'),
  progressFill: $('progressFill'),
  heroSub: $('heroSub'),
  dashDate: $('dashDate'),
  log: $('log'),
  toast: $('toast'),
  closeModal: $('closeModal'),
  closeRunningWarning: $('closeRunningWarning'),
  closeRemember: $('closeRemember'),
  closeRememberSetting: $('closeRememberSetting'),
  closeDefault: $('closeDefault'),
  noticeModal: $('noticeModal'),
  noticeTitle: $('noticeTitle'),
  noticeText: $('noticeText'),
  resumeBanner: $('resumeBanner'),
  btnToggleAutoSendText: $('btnToggleAutoSendText'),
  btnTogglePauseText: $('btnTogglePauseText'),
  btnToggleEngineText: $('btnToggleEngineText'),
  setAutoStart: $('setAutoStart'),
  setHeadless: $('setHeadless'),
  setTheme: $('setTheme'),
  versionFoot: $('versionFoot'),
  versionFootText: $('versionFootText'),
  aboutVersion: $('aboutVersion'),
  updateModal: $('updateModal'),
  updateTitle: $('updateTitle'),
  updateSub: $('updateSub'),
  updateChangelog: $('updateChangelog'),
  updateNow: $('updateNow'),
  updateLater: $('updateLater'),
  updateCancel: $('updateCancel'),
};

const DEFAULT_MESSAGES = {
  custom: '续火！！续火！！     🔥火花已续 [天数] 天',
  reignite: '续火！！！ 🔥火花已断     重燃中 [重燃进度]',
  expiring: '快点续火！！！ 火花还有 [剩余天数]消失了！',
};
const DEFAULT_CONFIG = {
  configVersion: 5,
  targetUsernames: '',
  sendTime: '00:01:00',
  fireDays: 1,
  maxRetryCount: 3,
  multiUserMode: 'sequential',
  customMessage: DEFAULT_MESSAGES.custom,
  reigniteMessage: DEFAULT_MESSAGES.reignite,
  expiringMessage: DEFAULT_MESSAGES.expiring,
  autoSendEnabled: true,
};
const OLD_MESSAGES = {
  custom: '续火 | 火花已续 [天数] 天',
  reignite: '续火 | 重燃中 [重燃进度]',
  expiring: '续火 | 火花即将消失 [剩余天数]',
};

let snapshot = { sentCount: 0, totalUsers: 0, state: 'Idle', fireDays: null, config: null, paused: false, nextTime: null };
let availableUsers = [];
let selectedTargets = [];
let autoSaveTimer = null;
let userFetchBusy = false;
let currentView = 'dashboard';
let closeBehavior = { action: 'ask', remember: false };
let closeRequestRunning = false;
let previousTargetCount = null;
let startupValidationDone = false;
let resumeNeeded = false;

/* ---------------- Toast ---------------- */
function toast(text, kind) {
  els.toast.textContent = text;
  els.toast.style.color = kind === 'error' ? 'var(--error)' : kind === 'success' ? 'var(--success)' : 'var(--text-1)';
  gsap.timeline()
    .to(els.toast, { opacity: 1, y: 0, duration: 0.25, ease: 'power2.out' })
    .to(els.toast, { opacity: 0, y: 16, duration: 0.28, ease: 'power2.in', delay: 2.2 });
}

/* ---------------- Log ---------------- */
function addLog(entry) {
  const empty = els.log.querySelector('.log-empty');
  if (empty) empty.remove();
  const div = document.createElement('div');
  div.className = 'log-entry';
  const t = document.createElement('span');
  t.className = 't';
  t.textContent = entry.time || new Date().toLocaleTimeString('zh-CN', { hour12: false });
  const m = document.createElement('span');
  m.className = `lv-${entry.level || 'INFO'}`;
  m.textContent = entry.msg;
  div.append(t, m);
  els.log.prepend(div);
  while (els.log.children.length > 200) els.log.removeChild(els.log.lastChild);
  gsap.fromTo(div, { y: -8, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.24, ease: 'power2.out' });
}

function clearLogView() {
  els.log.innerHTML = '<div class="log-empty">暂无日志</div>';
}

/* ---------------- Stats ---------------- */
function formatTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function updateCountdown() {
  if (!snapshot.nextTime) {
    els.countdownText.textContent = '--:--:--';
    return;
  }
  const diff = new Date(snapshot.nextTime).getTime() - Date.now();
  if (diff <= 0) {
    els.countdownText.textContent = '即将发送';
    return;
  }
  const h = Math.floor(diff / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  const s = Math.floor((diff % 60000) / 1000);
  els.countdownText.textContent = [h, m, s].map(n => String(n).padStart(2, '0')).join(':');
}

function renderStats(s) {
  if (!s) return;
  snapshot = Object.assign(snapshot, s);
  const sent = s.sentCount ?? snapshot.sentCount ?? 0;
  const total = s.totalUsers ?? snapshot.totalUsers ?? 0;
  els.statProgress.textContent = `${sent} / ${total}`;
  els.statFireDays.textContent = (s.fireDays ?? snapshot.fireDays ?? '-') === null ? '-' : (s.fireDays ?? snapshot.fireDays);
  const stateMap = { Idle: '等待中', SearchingUser: '搜索用户中', SendMessage: '发送中', Success: '已完成' };
  const stateText = stateMap[s.state || snapshot.state] || s.state || snapshot.state;
  els.statState.textContent = s.paused ? '已暂停' : stateText;
  els.statState.style.color = s.paused ? 'var(--warning)' : (s.state === 'Success' ? 'var(--success)' : 'var(--text-1)');
  els.btnToggleAutoSendText.textContent = snapshot.autoSendEnabled === false ? '开·定时发送' : '关·定时发送';
  els.btnTogglePauseText.textContent = snapshot.paused ? '继续发送' : '暂停/停止';
  els.heroSub.textContent = s.paused ? '任务已暂停，可随时恢复' : total ? '定时任务已就绪，正在按计划执行' : '请先获取并选择目标用户';
  els.nextTimeText.textContent = formatTime(snapshot.nextTime);
  const pct = total > 0 ? Math.min(100, (sent / total) * 100) : 0;
  gsap.to(els.progressFill, { width: `${pct}%`, duration: 0.5, ease: 'power2.out' });
}

function setEngineStatus(status) {
  els.engineStatus.dataset.status = status;
  const map = {
    stopped: '引擎未启动', loading: '引擎加载中…', injected: '引擎已就绪', running: '运行中',
    crashed: '引擎崩溃', 'load-failed': '加载失败', 'inject-failed': '注入失败',
  };
  els.engineStatusText.textContent = map[status] || status;
  const engineOn = ['loading', 'injected', 'running'].includes(status);
  els.btnToggleEngineText.textContent = engineOn ? '停止引擎' : '启动引擎';
  if (status === 'injected' || status === 'running') els.engineStatus.dataset.status = 'injected';
}

/* ---------------- Config ---------------- */
function normalizeConfig(raw) {
  const cfg = { ...DEFAULT_CONFIG, ...(raw || {}) };
  if (!cfg.configVersion || cfg.configVersion < 5) {
    cfg.customMessage = DEFAULT_MESSAGES.custom;
    cfg.reigniteMessage = DEFAULT_MESSAGES.reignite;
    cfg.expiringMessage = DEFAULT_MESSAGES.expiring;
    cfg.configVersion = 5;
  }
  if (!cfg.customMessage || cfg.customMessage === OLD_MESSAGES.custom) cfg.customMessage = DEFAULT_MESSAGES.custom;
  if (!cfg.reigniteMessage || cfg.reigniteMessage === OLD_MESSAGES.reignite) cfg.reigniteMessage = DEFAULT_MESSAGES.reignite;
  if (!cfg.expiringMessage || cfg.expiringMessage === OLD_MESSAGES.expiring) cfg.expiringMessage = DEFAULT_MESSAGES.expiring;
  if (cfg.multiUserMode !== 'random') cfg.multiUserMode = 'sequential';
  return cfg;
}

function fillConfigForm(cfg) {
  if (!cfg) return;
  const c = normalizeConfig(cfg);
  selectedTargets = String(c.targetUsernames || '').split('\n').map(u => u.trim()).filter(Boolean);
  renderUserList();
  els.cfgSendTime.value = c.sendTime;
  els.cfgFireDays.value = c.fireDays;
  els.cfgMaxRetry.value = c.maxRetryCount;
  els.cfgMessage.value = c.customMessage;
  els.cfgReignite.value = c.reigniteMessage;
  els.cfgExpiring.value = c.expiringMessage;
  els.cfgModeRandom.checked = c.multiUserMode === 'random';
  els.cfgModeSequential.checked = c.multiUserMode !== 'random';
  els.cfgAutoSend.checked = !!c.autoSendEnabled;
}

/* ---------------- Engine command ---------------- */
async function cmd(action, args) {
  return window.api.engineCommand(action, args);
}

async function refreshSnapshot() {
  const s = await cmd('snapshot');
  if (s && !s.error) renderStats(s);
}

/* ---------------- Navigation ---------------- */
function navigate(view) {
  const target = document.querySelector(`.view[data-view="${view}"]`);
  if (!target) return;
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v === target));
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.target === view));
  currentView = view;
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    gsap.fromTo(target, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out' });
  }
}

/* ---------------- User selection ---------------- */
function updateUserCount() {
  const total = els.userCheckList.querySelectorAll('input[type="checkbox"]').length;
  els.userCount.textContent = `${selectedTargets.length} / ${total} 人`;
}

function autoSaveTargets() {
  const status = els.engineStatus.dataset.status;
  if (status !== 'injected' && status !== 'running') return;
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(async () => {
    const list = selectedTargets.join('\n');
    await cmd('setTargetUsers', { list });
    const cfg = (await window.api.secureGet('config')) || {};
    cfg.targetUsernames = list;
    await window.api.secureSet('config', cfg);
    if (startupValidationDone) await window.api.secureSet('lastTargetCount', selectedTargets.length);
    refreshSnapshot();
  }, 400);
}

function syncSelectedFromDom() {
  selectedTargets = [...els.userCheckList.querySelectorAll('input[type="checkbox"]:checked')].map(cb => cb.value);
  updateUserCount();
  autoSaveTargets();
}

function renderUserList() {
  const names = [...new Set([...availableUsers, ...selectedTargets])];
  els.userCheckList.innerHTML = '';
  if (!names.length) {
    const empty = document.createElement('div');
    empty.className = 'user-empty';
    empty.textContent = '启动引擎后自动获取用户，也可手动添加';
    els.userCheckList.appendChild(empty);
  } else {
    names.forEach(name => {
      const label = document.createElement('label');
      label.className = 'user-option';
      label.title = name;
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = name;
      cb.checked = selectedTargets.includes(name);
      cb.addEventListener('change', syncSelectedFromDom);
      const span = document.createElement('span');
      span.textContent = name;
      label.append(cb, span);
      els.userCheckList.appendChild(label);
    });
  }
  updateUserCount();
}

function addManualUsers() {
  const raw = els.userManualInput.value.trim();
  if (!raw) return;
  raw.split(/[,，\n]/).forEach(name => {
    name = name.trim();
    if (!name) return;
    if (!availableUsers.includes(name)) availableUsers.push(name);
    if (!selectedTargets.includes(name)) selectedTargets.push(name);
  });
  els.userManualInput.value = '';
  renderUserList();
  autoSaveTargets();
}

async function fetchUsers(silent = false) {
  if (userFetchBusy) return null;
  const status = els.engineStatus.dataset.status;
  if (status !== 'injected' && status !== 'running') {
    if (!silent) toast('请先启动引擎', 'error');
    return null;
  }
  userFetchBusy = true;
  els.userCount.textContent = '获取中…';
  try {
    const r = await cmd('getUserList');
    if (!r || !Array.isArray(r.users)) {
      if (!silent) toast('获取失败：引擎未就绪', 'error');
      updateUserCount();
      return null;
    }
    availableUsers = r.users.slice();
    if (Array.isArray(r.targets) && r.targets.length && !selectedTargets.length) selectedTargets = r.targets.slice();
    renderUserList();
    await validateTargetCount();
    autoSaveTargets();
    if (!silent) {
      if (availableUsers.length) toast(`已获取 ${availableUsers.length} 个用户`, 'success');
      else toast('未检测到好友，请确认已登录；也可手动添加', 'error');
    }
    return r;
  } finally {
    userFetchBusy = false;
  }
}

async function validateTargetCount() {
  if (startupValidationDone || !selectedTargets.length) return;
  if (previousTargetCount !== null && Number(previousTargetCount) !== selectedTargets.length) {
    showNotice('续火人数有变化', `上次 ${previousTargetCount} 人，本次 ${selectedTargets.length} 人。请检查目标用户是否有改名或增减。`);
  }
  await window.api.secureSet('lastTargetCount', selectedTargets.length);
  startupValidationDone = true;
}

function scheduleFetchUsers(attempt = 0) {
  const delays = [2500, 6000, 12000];
  if (attempt >= delays.length) return;
  setTimeout(async () => {
    const r = await fetchUsers(true);
    if (!r || !r.users || !r.users.length) scheduleFetchUsers(attempt + 1);
  }, delays[attempt]);
}

/* ---------------- Cookie ---------------- */
function markCookie(ok) {
  els.cookieState.textContent = ok ? '已配置' : '未配置';
  els.cookieState.className = 'chip' + (ok ? ' ok' : '');
}

async function refreshCookieState() {
  const state = await window.api.getState();
  if (state && state.cookie) {
    els.cookieInput.value = state.cookie;
    markCookie(true);
  } else {
    markCookie(false);
  }
  if (state && state.engineRunning) setEngineStatus('running');
}

/* ---------------- Close dialog ---------------- */
function showCloseModal(data) {
  closeRequestRunning = !!(data && data.running);
  els.closeRunningWarning.hidden = !closeRequestRunning;
  els.closeRemember.checked = false;
  els.closeModal.hidden = false;
  gsap.fromTo(els.closeModal, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2, ease: 'power2.out' });
  gsap.fromTo(els.closeModal.querySelector('.modal'), { y: 16, scale: 0.97 }, { y: 0, scale: 1, duration: 0.28, ease: 'back.out(1.4)' });
  setTimeout(() => els.closeModal.querySelector('[data-close-action="minimize"]').focus(), 60);
}

function hideCloseModal() {
  gsap.to(els.closeModal, { autoAlpha: 0, duration: 0.16, ease: 'power2.in', onComplete: () => { els.closeModal.hidden = true; } });
}

async function applyCloseChoice(action, remember = false) {
  closeBehavior = { action, remember };
  if (remember) await window.api.secureSet('closeBehavior', closeBehavior);
  hideCloseModal();
  if (action === 'cancel') return;
  if (action === 'quit' && closeRequestRunning) await window.api.secureSet('interruptedTask', true);
  await window.api.closeAction(action, remember);
}

function showNotice(title, text) {
  els.noticeTitle.textContent = title;
  els.noticeText.textContent = text;
  els.noticeModal.hidden = false;
  gsap.fromTo(els.noticeModal, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2, ease: 'power2.out' });
  gsap.fromTo(els.noticeModal.querySelector('.modal'), { y: 14, scale: 0.97 }, { y: 0, scale: 1, duration: 0.26, ease: 'back.out(1.4)' });
  setTimeout(() => $('noticeOk').focus(), 60);
}

function hideNotice() {
  gsap.to(els.noticeModal, { autoAlpha: 0, duration: 0.16, ease: 'power2.in', onComplete: () => { els.noticeModal.hidden = true; } });
}

function syncCloseSettings() {
  els.closeRememberSetting.checked = !!closeBehavior.remember;
  els.closeDefault.querySelectorAll('button').forEach(b => {
    b.classList.toggle('active', b.dataset.value === closeBehavior.action);
  });
}

/* ---------------- 更新提示 ---------------- */
let appVersion = '';
let pendingUpdateInfo = null;

function setVersion(v) {
  if (v) appVersion = String(v);
  if (els.versionFootText) els.versionFootText.textContent = `v${appVersion} · 检查更新`;
  if (els.aboutVersion) els.aboutVersion.textContent = `版本 ${appVersion} · Windows 便携版`;
}

function changelogLines(text) {
  const lines = String(text || '').split('\n').map(s => s.trim()).filter(Boolean);
  return lines.length ? lines.map(l => l.replace(/^[-*]\s*/, '')) : ['本次更新包含若干改进与修复。'];
}

function showUpdateModal(info) {
  if (!info || !info.version) return;
  pendingUpdateInfo = info;
  // 优先级最高：先把其它弹窗收起来
  els.closeModal.hidden = true;
  els.noticeModal.hidden = true;
  els.updateTitle.textContent = `发现新版本 v${info.version}`;
  els.updateSub.textContent = `当前版本 v${info.local || appVersion}，新版本已发布`;
  els.updateChangelog.replaceChildren(...changelogLines(info.changelog).map(line => {
    const d = document.createElement('div');
    d.className = 'update-line';
    d.textContent = line;
    return d;
  }));
  els.updateModal.hidden = false;
  gsap.fromTo(els.updateModal, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2, ease: 'power2.out' });
  gsap.fromTo(els.updateModal.querySelector('.modal'), { y: 16, scale: 0.97 }, { y: 0, scale: 1, duration: 0.3, ease: 'back.out(1.4)' });
  setTimeout(() => els.updateNow.focus(), 60);
}

function hideUpdateModal() {
  gsap.to(els.updateModal, { autoAlpha: 0, duration: 0.16, ease: 'power2.in', onComplete: () => { els.updateModal.hidden = true; } });
}

async function handleVersionClick() {
  if (pendingUpdateInfo) return showUpdateModal(pendingUpdateInfo);
  toast('正在检查更新…');
  const r = await window.api.updateCheck();
  if (!r || !r.ok) { toast('暂时无法检查更新，请稍后再试', 'error'); return; }
  if (!r.isNewer) { toast(`已是最新版本 v${r.local || appVersion}`, 'success'); return; }
  showUpdateModal(r);
}

/* ---------------- Settings ---------------- */
function applyTheme(theme) {
  if (theme === 'auto') document.body.removeAttribute('data-theme');
  else document.body.setAttribute('data-theme', theme);
}

/* ---------------- Events ---------------- */
function onEvent({ type, data }) {
  switch (type) {
    case 'close-request':
      showCloseModal(data);
      break;
    case 'update-available':
      showUpdateModal(data);
      break;
    case 'update-applied':
      toast(data && data.version ? `已打开 v${data.version} 下载页` : '已打开下载页', 'success');
      break;
    case 'ready':
      fillConfigForm(data && data.config);
      renderStats(data);
      setEngineStatus('injected');
      if (resumeNeeded) {
        cmd('pause');
        toast('上次任务已中断，请点击「立即发送」继续', 'error');
      }
      scheduleFetchUsers();
      break;
    case 'engine-status':
      setEngineStatus(data && data.status);
      break;
    case 'log':
      addLog(data);
      break;
    case 'state':
      if (data) { snapshot.state = data.to; renderStats(snapshot); }
      break;
    case 'sent':
    case 'failed':
    case 'done':
      refreshSnapshot();
      if (type === 'done' && data && data.status === 'success') toast('今日续火全部完成', 'success');
      break;
    case 'notification':
      toast(data && (data.text || data.title) || '通知');
      break;
    case 'login-done':
      els.cookieInput.value = data && data.cookie ? data.cookie : '';
      markCookie(true);
      toast('登录成功，Cookie 已自动获取，正在启动引擎…', 'success');
      break;
    case 'error':
      toast((data && data.msg) || '错误', 'error');
      break;
  }
}

/* ---------------- Buttons ---------------- */
function bindButtons() {
  document.querySelectorAll('.nav-item').forEach(btn => btn.addEventListener('click', () => navigate(btn.dataset.target)));
  els.closeModal.addEventListener('click', e => { if (e.target === els.closeModal) applyCloseChoice('cancel', false); });
  $('noticeOk').addEventListener('click', hideNotice);
  els.noticeModal.addEventListener('click', e => { if (e.target === els.noticeModal) hideNotice(); });
  els.closeModal.querySelectorAll('[data-close-action]').forEach(btn => {
    btn.addEventListener('click', () => applyCloseChoice(btn.dataset.closeAction, els.closeRemember.checked));
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !els.closeModal.hidden) applyCloseChoice('cancel', false);
  });

  $('btnSaveCookie').addEventListener('click', async () => {
    const str = els.cookieInput.value.trim();
    if (!str) { toast('请先粘贴 Cookie', 'error'); return; }
    const r = await window.api.saveCookie(str);
    if (r && r.ok) { markCookie(true); toast(`已保存 ${r.count} 个 Cookie`, 'success'); }
    else toast((r && r.reason) || '保存失败', 'error');
  });
  $('btnLogin').addEventListener('click', async () => {
    toast('请在登录窗口扫码登录，成功后自动关闭…');
    await window.api.startLogin();
  });
  $('btnClearCookie').addEventListener('click', async () => {
    await window.api.clearCookie();
    els.cookieInput.value = '';
    markCookie(false);
    toast('Cookie 已清除');
  });

  $('btnFetchUsers').addEventListener('click', () => fetchUsers());
  $('btnSelectAll').addEventListener('click', () => {
    els.userCheckList.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = true; });
    syncSelectedFromDom();
  });
  $('btnSelectNone').addEventListener('click', () => {
    els.userCheckList.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = false; });
    syncSelectedFromDom();
  });
  $('btnAddUser').addEventListener('click', addManualUsers);
  els.userManualInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); addManualUsers(); }
  });

  $('btnSaveConfig').addEventListener('click', async () => {
    syncSelectedFromDom();
    const cfg = {
      targetUsernames: selectedTargets.join('\n'),
      sendTime: els.cfgSendTime.value.trim() || '00:01:00',
      fireDays: parseInt(els.cfgFireDays.value, 10) || 0,
      maxRetryCount: Math.max(1, Math.min(20, parseInt(els.cfgMaxRetry.value, 10) || 3)),
      multiUserMode: els.cfgModeRandom.checked ? 'random' : 'sequential',
      customMessage: els.cfgMessage.value.trim() || DEFAULT_MESSAGES.custom,
      reigniteMessage: els.cfgReignite.value.trim() || DEFAULT_MESSAGES.reignite,
      expiringMessage: els.cfgExpiring.value.trim() || DEFAULT_MESSAGES.expiring,
      autoSendEnabled: els.cfgAutoSend.checked,
      configVersion: 5,
    };
    const r = await cmd('setConfig', cfg);
    if (r && !r.error) {
      await window.api.secureSet('config', cfg);
      toast('配置已保存并加密存储', 'success');
      refreshSnapshot();
    } else toast('保存失败：引擎未就绪', 'error');
  });

  const applySendMode = async () => {
    const mode = els.cfgModeRandom.checked ? 'random' : 'sequential';
    const cfg = normalizeConfig(await window.api.secureGet('config'));
    cfg.multiUserMode = mode;
    await window.api.secureSet('config', cfg);
    await cmd('setConfig', { multiUserMode: mode });
    toast(mode === 'random' ? '已切换为随机发送' : '已切换为顺序发送');
  };
  els.cfgModeSequential.addEventListener('change', applySendMode);
  els.cfgModeRandom.addEventListener('change', applySendMode);

  $('btnToggleEngine').addEventListener('click', async () => {
    const status = els.engineStatus.dataset.status;
    if (['loading', 'injected', 'running'].includes(status)) {
      await window.api.stopEngine();
      setEngineStatus('stopped');
    } else {
      setEngineStatus('loading');
      await window.api.startEngine();
    }
  });
  $('btnToggleAutoSend').addEventListener('click', async () => {
    await cmd('toggleAutoSend');
    refreshSnapshot();
  });
  $('btnTogglePause').addEventListener('click', async () => {
    await cmd(snapshot.paused ? 'resume' : 'pause');
    refreshSnapshot();
  });
  $('btnSendNow').addEventListener('click', async () => {
    const btn = $('btnSendNow');
    if (btn.disabled) return;
    btn.disabled = true;
    if (resumeNeeded) {
      resumeNeeded = false;
      els.resumeBanner.hidden = true;
      await window.api.secureSet('interruptedTask', false);
    }
    toast('正在提交发送任务…');
    els.statState.textContent = '提交中';
    els.statState.style.color = 'var(--warning)';
    try {
      const r = await Promise.race([
        cmd('start'),
        new Promise(resolve => setTimeout(() => resolve({ timeout: true }), 5000)),
      ]);
      if (!r || r === null || r.timeout || r.error) toast('引擎未响应，请确认引擎已启动', 'error');
    } catch (_) {
      toast('提交失败，请稍后重试', 'error');
    } finally {
      setTimeout(() => {
        btn.disabled = false;
        refreshSnapshot();
      }, 400);
      setTimeout(() => {
        if (els.statState.textContent === '提交中') {
          els.statState.textContent = '等待中';
          els.statState.style.color = 'var(--text-1)';
        }
      }, 2600);
    }
  });
  $('btnResetDay').addEventListener('click', async () => { await cmd('resetDay'); toast('今日记录已重置'); refreshSnapshot(); });

  $('btnClearLog').addEventListener('click', clearLogView);
  $('btnExportLog').addEventListener('click', () => {
    const lines = [...els.log.querySelectorAll('.log-entry')]
      .map(e => `${e.querySelector('.t').textContent} ${e.querySelector('[class^="lv-"]:not(.t)')?.textContent || ''}`)
      .join('\n');
    const blob = new Blob([lines], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `续火日志_${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  els.closeDefault.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', async () => {
      closeBehavior.action = btn.dataset.value;
      closeBehavior.remember = els.closeRememberSetting.checked;
      await window.api.secureSet('closeBehavior', closeBehavior);
      syncCloseSettings();
      toast('关闭行为已保存');
    });
  });
  els.closeRememberSetting.addEventListener('change', async () => {
    closeBehavior.remember = els.closeRememberSetting.checked;
    await window.api.secureSet('closeBehavior', closeBehavior);
    toast(closeBehavior.remember ? '已记住关闭选择' : '恢复每次询问');
  });
  els.setAutoStart.addEventListener('change', async () => {
    await window.api.secureSet('autoStartEngine', els.setAutoStart.checked);
    toast('启动设置已保存');
  });
  els.setHeadless.addEventListener('change', async () => {
    await window.api.setDebugMode(!els.setHeadless.checked);
    toast(els.setHeadless.checked ? '已切换为无头运行' : '引擎调试窗口已开启');
  });
  els.setTheme.addEventListener('change', async () => {
    applyTheme(els.setTheme.value);
    await window.api.secureSet('theme', els.setTheme.value);
    toast('主题已切换');
  });
  els.versionFoot.addEventListener('click', handleVersionClick);
  els.versionFoot.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleVersionClick(); }
  });
  els.updateNow.addEventListener('click', async () => {
    const r = await window.api.updateAction('now');
    hideUpdateModal();
    toast(r && r.ok ? '已打开下载页，下载后替换当前 exe 即可' : '打开下载页失败，请手动访问 Release 页面', r && r.ok ? 'success' : 'error');
  });
  els.updateLater.addEventListener('click', async () => {
    await window.api.updateAction('later');
    hideUpdateModal();
    toast('已排期：空闲 5 分钟后自动更新，若正在续火则等本次完成');
  });
  els.updateCancel.addEventListener('click', async () => {
    await window.api.updateAction('cancel');
    hideUpdateModal();
    toast('已取消，可点击左下角版本号再次打开');
  });
  $('btnResetData').addEventListener('click', async () => {
    if (!confirm('确定清除本地数据吗？需要重新登录并重新选择好友。')) return;
    await window.api.clearCookie();
    await window.api.secureSet('config', {});
    await window.api.secureSet('closeBehavior', { action: 'ask', remember: false });
    await window.api.secureSet('lastTargetCount', null);
    await window.api.secureSet('interruptedTask', false);
    previousTargetCount = null;
    startupValidationDone = false;
    resumeNeeded = false;
    els.resumeBanner.hidden = true;
    availableUsers = [];
    selectedTargets = [];
    renderUserList();
    els.cookieInput.value = '';
    markCookie(false);
    toast('本地数据已清除');
  });
}

/* ---------------- Init ---------------- */
async function init() {
  clearLogView();
  renderUserList();
  window.api.onEvent(onEvent);
  // 版本号 + 是否有待处理的更新（启动弹窗，优先级最高）
  const bootState = await window.api.getState();
  setVersion(bootState && bootState.version);
  if (bootState && bootState.update && bootState.update.version) {
    showUpdateModal({ ...bootState.update, local: bootState.version });
  }
  bindButtons();
  els.dashDate.textContent = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
  updateCountdown();
  setInterval(updateCountdown, 1000);

  const behavior = await window.api.getCloseBehavior();
  if (behavior && behavior.action) closeBehavior = behavior;
  syncCloseSettings();

  const theme = await window.api.secureGet('theme');
  els.setTheme.value = theme || 'auto';
  applyTheme(els.setTheme.value);

  const autoStart = await window.api.secureGet('autoStartEngine');
  els.setAutoStart.checked = autoStart === null ? true : !!autoStart;
  const debugEngine = await window.api.secureGet('debugEngine');
  els.setHeadless.checked = debugEngine === null ? true : !debugEngine;
  previousTargetCount = await window.api.secureGet('lastTargetCount');
  resumeNeeded = !!(await window.api.secureGet('interruptedTask'));
  els.resumeBanner.hidden = !resumeNeeded;

  await refreshCookieState();
  const savedConfig = await window.api.secureGet('config');
  const initialConfig = normalizeConfig(savedConfig || DEFAULT_CONFIG);
  fillConfigForm(initialConfig);
  if (!savedConfig || savedConfig.configVersion !== 5) await window.api.secureSet('config', initialConfig);
  await validateTargetCount();

  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    gsap.fromTo('.nav-item', { opacity: 0, x: 12 }, { opacity: 1, x: 0, duration: 0.35, stagger: 0.04, ease: 'power2.out' });
    gsap.fromTo('.view.active', { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out' });
  }
}

init();
