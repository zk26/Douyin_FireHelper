'use strict';

/* 抖音续火助手 · 控制面板逻辑 */

const $ = id => document.getElementById(id);
const els = {
  engineStatus: $('engineStatus'),
  engineStatusText: $('engineStatusText'),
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
  confirmModal: $('confirmModal'),
  noticeTitle: $('noticeTitle'),
  noticeText: $('noticeText'),
  resumeBanner: $('resumeBanner'),
  btnToggleAutoSendText: $('btnToggleAutoSendText'),
  btnTogglePauseText: $('btnTogglePauseText'),
  btnToggleEngineText: $('btnToggleEngineText'),
  setAutoStart: $('setAutoStart'),
  setHeadless: $('setHeadless'),
  setTheme: $('setTheme'),
  notifyMode: $('notifyMode'),
  versionFoot: $('versionFoot'),
  versionFootText: $('versionFootText'),
  aboutVersion: $('aboutVersion'),
  updateModal: $('updateModal'),
  updateTitle: $('updateTitle'),
  updateSub: $('updateSub'),
  updateChangelog: $('updateChangelog'),
  updateProgress: $('updateProgress'),
  updateProgressBar: $('updateProgressBar'),
  updateProgressText: $('updateProgressText'),
  updateChoices: $('updateChoices'),
  updateNow: $('updateNow'),
  updateOfficial: $('updateOfficial'),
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

const EMPTY_SNAPSHOT = { sentCount: 0, totalUsers: 0, state: 'Idle', fireDays: null, config: null, paused: false, nextTime: null };
let snapshot = { ...EMPTY_SNAPSHOT };
let accountId = null;
let accountRevision = 0;
let accountChanging = false;
let pendingEvents = [];
let sendHistory = {};
let availableUsers = [];
let selectedTargets = [];
const friendsState = new Map(); // 账号id -> { available: [], selected: [] }：非当前账号卡片的好友状态
const avatarStore = new Map();  // 好友名 -> 头像 URL：获取好友时顺带收集，缺失时用首字徽章兜底
const sparkStore = new Map();   // 好友名 -> 火花天数：获取好友时从会话行名字右侧的火花图标旁解析

function mergeSparks(sparks) {
  if (!sparks || typeof sparks !== 'object') return;
  Object.entries(sparks).forEach(([name, days]) => {
    if (name && Number(days) > 0 && !sparkStore.has(name)) sparkStore.set(name, Number(days));
  });
}

function mergeAvatars(avatars) {
  if (!avatars || typeof avatars !== 'object') return;
  Object.entries(avatars).forEach(([name, url]) => {
    if (name && url && !avatarStore.has(name)) avatarStore.set(name, String(url));
  });
}

function fallbackAvatar(name) {
  const b = document.createElement('span');
  b.className = 'user-avatar user-avatar-fb';
  b.textContent = [...String(name)][0] || '?';
  const palette = ['#a78bfa', '#f472b6', '#60a5fa', '#34d399', '#fbbf24'];
  const hash = [...String(name)].reduce((s, c) => s + (c.codePointAt(0) || 0), 0);
  b.style.background = palette[hash % palette.length];
  return b;
}

function avatarNode(name) {
  const raw = avatarStore.get(name);
  if (!raw) return fallbackAvatar(name);
  // 群聊拼贴：多张成员头像 "url1|url2|..." → 2x2 网格还原真实群头像
  const urls = String(raw).split('|').filter(Boolean);
  if (urls.length > 1) {
    const box = document.createElement('span');
    box.className = 'user-avatar user-avatar-collage';
    urls.slice(0, 4).forEach(u => {
      const part = document.createElement('img');
      part.src = u;
      part.alt = '';
      part.loading = 'lazy';
      part.addEventListener('error', () => { part.style.visibility = 'hidden'; });
      box.appendChild(part);
    });
    return box;
  }
  const img = document.createElement('img');
  img.className = 'user-avatar';
  img.src = urls[0];
  img.alt = '';
  img.loading = 'lazy';
  img.addEventListener('error', () => img.replaceWith(fallbackAvatar(name)));
  return img;
}

/* 勾选结果按获取顺序重排：发送顺序与抖音会话列表一致，手动新增的排最后 */
function orderSelection(checked, available) {
  const set = new Set(checked);
  return available.filter(n => set.has(n)).concat(checked.filter(n => !available.includes(n)));
}
let taskAccountId = null;
let taskTargets = [];
let taskLoadedConfig = null;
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
function logStamp(time) {
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('.');
  const t = /^\d{1,2}:\d{2}:\d{2}$/.test(time || '') ? time : now.toLocaleTimeString('zh-CN', { hour12: false });
  return `${date} ${t}`;
}

function addLog(entry) {
  const empty = els.log.querySelector('.log-empty');
  if (empty) empty.remove();
  const div = document.createElement('div');
  div.className = 'log-entry';
  const acct = document.createElement('span');
  acct.className = 'acct' + (!entry.account || entry.account === '系统' ? ' sys' : '');
  acct.textContent = `[${entry.account || '系统'}]`;
  const t = document.createElement('span');
  t.className = 't';
  t.textContent = logStamp(entry.time);
  const m = document.createElement('span');
  m.className = `lv-${entry.level || 'INFO'}`;
  m.textContent = entry.msg;
  div.append(acct, t, m);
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
  const percent = Math.round(pct);
  els.progressFill.style.setProperty('--progress', `${percent}%`);
  els.progressFill.setAttribute('aria-valuenow', percent);
  $('progressPercent').textContent = `${percent}%`;
}

function renderHeatmap() {
  const rows = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - 6 + index);
    const key = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
    const hours = sendHistory[key] || [];
    return { label: `${date.getMonth() + 1}/${date.getDate()}`, counts: Array.from({ length: 12 }, (_, slot) => (hours[slot * 2] || 0) + (hours[slot * 2 + 1] || 0)) };
  });
  const hour = slot => String(slot * 2).padStart(2, '0');
  const range = slot => `${hour(slot)}:00–${String(slot * 2 + 1).padStart(2, '0')}:59`;
  const peak = Math.max(...rows.flatMap(row => row.counts));
  const table = $('sendHeatmap');
  table.replaceChildren();
  const header = table.createTHead().insertRow();
  const heading = (row, label, scope) => {
    const cell = document.createElement('th');
    cell.scope = scope;
    cell.textContent = label;
    row.appendChild(cell);
    return cell;
  };
  heading(header, '日期', 'col');
  for (let slot = 0; slot < 12; slot++) heading(header, hour(slot), 'col');
  const body = table.createTBody();
  rows.forEach(({ label, counts }) => {
    const row = body.insertRow();
    heading(row, label, 'row');
    const dailyPeak = Math.max(...counts);
    counts.forEach((count, slot) => {
      const cell = row.insertCell();
      cell.dataset.level = count ? Math.ceil(count / peak * 3) : 0;
      cell.textContent = count || '·';
      cell.title = `${label} ${range(slot)}，成功 ${count} 次${count && count === dailyPeak ? '（当日峰值）' : ''}`;
      cell.setAttribute('aria-label', cell.title);
    });
  });
  const peakDay = rows.findLast(row => row.counts.includes(peak));
  $('heatSummary').textContent = peak ? `峰值 ${peakDay.label} ${range(peakDay.counts.indexOf(peak))} · ${peak} 次` : '暂无发送记录';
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

function fillTaskForm(cfg) {
  if (!cfg) return;
  const c = normalizeConfig(cfg);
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

function fillConfigForm(cfg) {
  if (!cfg) return;
  const c = normalizeConfig(cfg);
  selectedTargets = String(c.targetUsernames || '').split('\n').map(u => u.trim()).filter(Boolean);
  renderUserList();
  fillTaskForm(c);
}

/* ---------------- Engine command ---------------- */
async function cmd(action, args) {
  if (!accountId || accountChanging) return { error: '账号正在切换' };
  return window.api.engineCommand(action, args, accountId);
}

async function refreshSnapshot() {
  const revision = accountRevision;
  const s = await cmd('snapshot');
  if (revision === accountRevision && s && !s.error) renderStats(s);
}

/* ---------------- Navigation ---------------- */
function navigate(view) {
  const target = document.querySelector(`.view[data-view="${view}"]`);
  if (!target) return;
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v === target));
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.target === view));
  currentView = view;
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const offsetY = view === 'logs' || view === 'accounts' ? 0 : 14;
    gsap.fromTo(target, { opacity: 0, y: offsetY }, { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out' });
  }
}

/* ---------------- User selection ---------------- */
function updateUserCount() {
  const total = els.userCheckList.querySelectorAll('input[type="checkbox"]').length;
  els.userCount.textContent = `${selectedTargets.length} / ${total} 人`;
}

async function saveConfig(patch, message, targetId) {
  const target = targetId || taskAccountId;
  if (accountChanging || !target) return;
  const revision = accountRevision;
  try {
    const result = await window.api.saveConfig(target, patch);
    if (revision !== accountRevision) return;
    if (!result?.ok) return toast(result?.error || '保存失败', 'error');
    if (target === accountId) {
      if (message) toast(result.synced ? message : `${message}，引擎就绪后生效`, 'success');
      if (result.synced) refreshSnapshot();
      else renderStats({ fireDays: patch.fireDays ?? snapshot.fireDays, autoSendEnabled: patch.autoSendEnabled ?? snapshot.autoSendEnabled });
    } else {
      if (message) toast(`${message}，该账号启动引擎后生效`, 'success');
      if (target === taskAccountId) taskLoadedConfig = { ...taskLoadedConfig, ...patch };
    }
  } catch {
    if (revision === accountRevision) toast('保存失败', 'error');
  }
}

function autoSaveTargets() {
  saveConfig({ targetUsernames: selectedTargets.join('\n') }, undefined, accountId);
}

function syncSelectedFromDom() {
  const checked = [...els.userCheckList.querySelectorAll('input[type="checkbox"]:checked')].map(cb => cb.value);
  selectedTargets = orderSelection(checked, availableUsers);
  updateUserCount();
  autoSaveTargets();
}

function renderUserList() {
  renderFriendsListInto(els.userCheckList, els.userCount, availableUsers, selectedTargets);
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

/* 非当前账号卡片：手动添加好友 */
function addCardUsers(id) {
  const input = cardEl(id)?.querySelector('.user-manual-input');
  const raw = input?.value.trim();
  const st = friendsState.get(id);
  if (!raw || !st) return;
  raw.split(/[,，\n]/).forEach(name => {
    name = name.trim();
    if (!name) return;
    if (!st.available.includes(name)) st.available.push(name);
    if (!st.selected.includes(name)) st.selected.push(name);
  });
  input.value = '';
  renderFriendsList(id);
  saveConfig({ targetUsernames: st.selected.join('\n') }, undefined, id);
}

/* 非当前账号卡片：勾选同步 + 落盘 */
function syncCardSelection(id) {
  const card = cardEl(id);
  const st = friendsState.get(id);
  if (!card || !st) return;
  const checked = [...card.querySelectorAll('.user-check-list input[type="checkbox"]:checked')].map(cb => cb.value);
  st.selected = orderSelection(checked, st.available);
  renderFriendsList(id);
  saveConfig({ targetUsernames: st.selected.join('\n') }, undefined, id);
}

async function fetchUsers(target, silent = false) {
  const id = target || accountId;
  if (userFetchBusy) return null;
  // 当前账号：走全局状态 + 人数校验
  if (id === accountId) {
    const status = els.engineStatus.dataset.status;
    if (status !== 'injected' && status !== 'running') {
      if (!silent) toast('请先启动引擎', 'error');
      return null;
    }
    userFetchBusy = true;
    if (els.userCount) els.userCount.textContent = '获取中…';
    try {
      const r = await cmd('getUserList');
      if (!r || !Array.isArray(r.users)) {
        if (!silent) toast('获取失败：引擎未就绪', 'error');
        if (els.userCount) updateUserCount();
        return null;
      }
      availableUsers = r.users.slice();
      mergeAvatars(r.avatars);
      mergeSparks(r.sparks);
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
  // 其他账号：用其自己的引擎获取，结果保存在各自卡片
  const acc = accountsCache.find(a => a.id === id);
  const st = friendsState.get(id);
  if (!acc || !acc.engineRunning) {
    if (!silent) toast('该账号引擎未启动，无法获取', 'error');
    return null;
  }
  const card = cardEl(id);
  const countEl = card?.querySelector('.user-count');
  if (countEl) countEl.textContent = '获取中…';
  try {
    const r = await window.api.engineCommand('getUserList', undefined, id);
    if (!r || !Array.isArray(r.users)) {
      if (!silent) toast('获取失败：引擎未就绪', 'error');
      renderFriendsList(id);
      return null;
    }
    st.available = r.users.slice();
    mergeAvatars(r.avatars);
    mergeSparks(r.sparks);
    if (Array.isArray(r.targets) && r.targets.length && !st.selected.length) st.selected = r.targets.slice();
    renderFriendsList(id);
    if (!silent) {
      if (st.available.length) toast(`已获取 ${st.available.length} 个用户`, 'success');
      else toast('未检测到好友，请确认该账号已登录；也可手动添加', 'error');
    }
    return r;
  } catch {
    renderFriendsList(id);
    return null;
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
    const r = await fetchUsers(accountId, true);
    if (!r || !r.users || !r.users.length) scheduleFetchUsers(attempt + 1);
  }, delays[attempt]);
}

/* ---------------- Account cards ---------------- */
let accountsCache = [];
let lastState = null;

function accountNameOf(id) {
  const acc = accountsCache.find(a => a.id === id);
  return acc ? acc.name : '系统';
}

function cardEl(id) {
  return document.querySelector(`#accountCards .account-card[data-id="${id}"]`);
}

function setCardCookieChip(id, ok) {
  const chip = document.querySelector(`#accountCards .account-card[data-id="${id}"] .chip[data-role="cookie"]`);
  if (!chip) return;
  chip.textContent = ok ? '已登录' : '未登录';
  chip.classList.toggle('ok', !!ok);
}

function buildFriendsCard(accId) {
  const card = document.createElement('div');
  card.className = 'card account-friends';
  card.innerHTML = `
    <div class="card-head"><h3>续火好友</h3><span class="chip soft user-count">0 / 0 人</span></div>
    <div class="btn-row">
      <button class="btn btn-tonal" data-card-action="fetch-users" data-id="${accId}"><svg><use href="#i-refresh"/></svg>获取好友</button>
      <button class="btn btn-text" data-card-action="select-all" data-id="${accId}">全选</button>
      <button class="btn btn-text" data-card-action="select-none" data-id="${accId}">取消全选</button>
    </div>
    <div class="user-check-list"></div>
    <div class="btn-row user-add-row">
      <input class="input user-manual-input" aria-label="手动添加用户名" placeholder="输入好友名称">
      <button class="btn btn-tonal" data-card-action="add-user" data-id="${accId}">添加</button>
    </div>`;
  return card;
}

function buildAccountCard(acc, isActive, total) {
  const card = document.createElement('div');
  card.className = 'card account-card' + (isActive ? ' current' : '');
  card.dataset.id = acc.id;

  const head = document.createElement('div');
  head.className = 'account-card-head';
  const avatar = document.createElement('img');
  avatar.className = 'profile-avatar';
  avatar.src = 'assets/logo.png';
  avatar.alt = '';
  const info = document.createElement('div');
  info.className = 'profile-info';
  const name = document.createElement('h3');
  name.textContent = acc.name;
  const badges = document.createElement('div');
  badges.className = 'profile-badges';
  if (isActive) {
    const cur = document.createElement('span');
    cur.className = 'chip soft';
    cur.textContent = '当前使用';
    badges.appendChild(cur);
  }
  if (acc.engineRunning) {
    const run = document.createElement('span');
    run.className = 'chip soft';
    run.textContent = '运行中';
    badges.appendChild(run);
  }
  const cookieChip = document.createElement('span');
  cookieChip.className = 'chip' + (acc.loggedIn ? ' ok' : '');
  cookieChip.dataset.role = 'cookie';
  cookieChip.textContent = acc.loggedIn ? '已登录' : '未登录';
  badges.appendChild(cookieChip);
  info.append(name, badges);

  const actions = document.createElement('div');
  actions.className = 'btn-row';
  const actionBtn = (label, action, cls) => {
    const btn = document.createElement('button');
    btn.className = cls;
    btn.dataset.cardAction = action;
    btn.dataset.id = acc.id;
    btn.textContent = label;
    return btn;
  };
  if (!isActive) actions.appendChild(actionBtn('设为当前', 'select', 'btn btn-tonal'));
  actions.appendChild(actionBtn('重命名', 'rename', 'btn btn-text'));
  if (total > 1) actions.appendChild(actionBtn('移除', 'remove', 'btn btn-text'));
  // 折叠成一行：当前账号默认展开，其他账号默认折叠
  const startCollapsed = !isActive;
  if (startCollapsed) card.classList.add('collapsed');
  const fold = document.createElement('button');
  fold.type = 'button';
  fold.className = 'account-fold-btn';
  fold.textContent = startCollapsed ? '▸' : '▾';
  fold.title = '折叠 / 展开卡片';
  fold.setAttribute('aria-expanded', String(!startCollapsed));
  fold.addEventListener('click', () => {
    const nowCollapsed = card.classList.toggle('collapsed');
    fold.textContent = nowCollapsed ? '▸' : '▾';
    fold.setAttribute('aria-expanded', String(!nowCollapsed));
  });
  actions.appendChild(fold);
  head.append(avatar, info, actions);

  const body = document.createElement('div');
  body.className = 'account-card-body';
  const cred = document.createElement('div');
  cred.className = 'card account-cred';
  const credHead = document.createElement('div');
  credHead.className = 'card-head';
  const credTitle = document.createElement('h3');
  credTitle.textContent = '登录凭证';
  credHead.appendChild(credTitle);
  const ta = document.createElement('textarea');
  ta.className = 'input mono cookie-input';
  ta.rows = 5;
  ta.spellcheck = false;
  ta.placeholder = '扫码登录或粘贴 Cookie';
  ta.value = acc.cookie || '';
  const credRow = document.createElement('div');
  credRow.className = 'btn-row';
  credRow.append(
    actionBtn('扫码登录', 'login', 'btn btn-primary'),
    actionBtn('保存 Cookie', 'save-cookie', 'btn btn-tonal'),
    actionBtn('清除', 'clear-cookie', 'btn btn-text'),
  );
  const credHint = document.createElement('p');
  credHint.className = 'hint';
  credHint.textContent = '凭证加密保存在本机。';
  cred.append(credHead, ta, credRow, credHint);
  body.appendChild(cred);
  // 每个账号都有自己的续火好友区（用各自引擎获取）
  body.appendChild(buildFriendsCard(acc.id));

  card.append(head, body);
  return card;
}

function renderAccountCards(state) {
  const wrap = $('accountCards');
  if (!wrap) return;
  wrap.replaceChildren(...state.accounts.map(acc => buildAccountCard(acc, acc.id === state.id, state.accounts.length)));
  const activeCard = wrap.querySelector(`.account-card[data-id="${state.id}"]`);
  els.userCheckList = activeCard?.querySelector('.user-check-list') || null;
  els.userCount = activeCard?.querySelector('.user-count') || null;
  els.userManualInput = activeCard?.querySelector('.user-manual-input') || null;
  renderUserList();
  state.accounts.forEach(acc => { if (acc.id !== state.id) renderFriendsList(acc.id); });
}

/* ---------- 好友列表渲染（当前账号走全局状态，其他账号走 friendsState） ---------- */
function renderFriendsListInto(listEl, countEl, available, selected) {
  if (!listEl) return;
  const names = [...new Set([...available, ...selected])];
  listEl.replaceChildren();
  if (!names.length) {
    const empty = document.createElement('div');
    empty.className = 'user-empty';
    empty.textContent = '启动引擎后自动获取用户，也可手动添加';
    listEl.appendChild(empty);
  } else {
    names.forEach(name => {
      const label = document.createElement('label');
      label.className = 'user-option';
      label.title = name;
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = name;
      cb.checked = selected.includes(name);
      const span = document.createElement('span');
      span.textContent = name;
      label.append(cb, avatarNode(name), span);
      // 名字后跟火花状态（引擎从会话行「名字右侧的火花图标」解析的天数）；名字超长靠 CSS 截断、悬浮 title 显示全名
      const days = sparkStore.get(name);
      if (days > 0) {
        const fire = document.createElement('span');
        fire.className = 'user-fire';
        fire.textContent = `🔥${days}`;
        label.appendChild(fire);
      }
      listEl.appendChild(label);
    });
  }
  if (countEl) countEl.textContent = `${selected.length} / ${names.length} 人`;
}

function renderFriendsList(id) {
  const card = cardEl(id);
  const st = friendsState.get(id);
  if (!card || !st) return;
  renderFriendsListInto(card.querySelector('.user-check-list'), card.querySelector('.user-count'), st.available, st.selected);
}

function renderAccountPicker(state) {
  accountsCache = state.accounts;
  lastState = state;
  const picker = $('activeAccount');
  picker.replaceChildren(...state.accounts.map(({ id, name }) => new Option(name, id)));
  picker.value = state.id;
}

function applyAccount(state) {
  accountId = state.id;
  accountRevision++;
  userFetchBusy = false;
  availableUsers = [];
  previousTargetCount = state.lastTargetCount;
  startupValidationDone = false;
  resumeNeeded = !!state.interruptedTask;
  els.resumeBanner.hidden = !resumeNeeded;
  els.noticeModal.hidden = true;
  clearLogView();
  renderAccountPicker(state);
  const config = normalizeConfig(state.config);
  fillConfigForm(config);
  // 好友状态种子：当前账号用全局选择，其他账号用各自配置里的 targets
  state.accounts.forEach(acc => {
    const prev = friendsState.get(acc.id);
    const selected = acc.id === state.id
      ? selectedTargets
      : ((acc.targets && acc.targets.length ? acc.targets : prev?.selected) || []);
    friendsState.set(acc.id, { available: prev?.available || [], selected });
  });
  renderAccountCards(state);
  if (els.userManualInput) els.userManualInput.value = '';
  taskAccountId = state.id;
  taskLoadedConfig = config;
  taskTargets = selectedTargets;
  renderTasksAccounts();
  snapshot = { ...EMPTY_SNAPSHOT };
  renderStats({ fireDays: config.fireDays, autoSendEnabled: config.autoSendEnabled, totalUsers: selectedTargets.length });
  setEngineStatus(state.engineRunning ? 'loading' : 'stopped');
  sendHistory = state.sendHistory || {};
  renderHeatmap();
  updateCountdown();
}

async function refreshAccountView() {
  const state = await window.api.getState();
  if (!state || state.error) return;
  renderAccountPicker(state);
  renderAccountCards(state);
}

/* ---------------- 任务页账号分项 ---------------- */
function renderTasksAccounts() {
  const list = $('tasksAccountList');
  if (!list) return;
  const accounts = lastState ? lastState.accounts : accountsCache;
  if (!accounts || !accounts.length) return;
  list.replaceChildren(...accounts.map(acc => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tasks-account-item' + (acc.id === taskAccountId ? ' active' : '');
    const name = document.createElement('span');
    name.textContent = acc.name;
    name.title = acc.name;
    btn.appendChild(name);
    if (acc.id === accountId) {
      const chip = document.createElement('span');
      chip.className = 'chip soft';
      chip.textContent = '当前';
      btn.appendChild(chip);
    }
    if (acc.engineRunning) {
      const run = document.createElement('span');
      run.className = 'chip ok';
      run.textContent = '运行中';
      btn.appendChild(run);
    }
    btn.addEventListener('click', () => selectTaskAccount(acc.id));
    return btn;
  }));
  const current = accounts.find(a => a.id === taskAccountId);
  const title = $('taskFormTitle');
  if (title && current) title.textContent = `${current.name} · 基础配置`;
}

async function selectTaskAccount(id) {
  if (!id || id === taskAccountId || accountChanging) return;
  taskAccountId = id;
  renderTasksAccounts();
  const cfg = normalizeConfig(await window.api.secureGet('config', id));
  taskLoadedConfig = cfg;
  taskTargets = String(cfg.targetUsernames || '').split('\n').map(u => u.trim()).filter(Boolean);
  fillTaskForm(cfg);
}

async function restoreEngineStatus() {
  const revision = accountRevision;
  const data = await cmd('snapshot');
  if (revision === accountRevision && data && !data.error && els.engineStatus.dataset.status === 'loading') {
    onEvent({ type: 'ready', data, accountId });
  }
}

async function runAccountAction(operation, apply, message, idOverride) {
  if (!accountId || accountChanging) return false;
  accountChanging = true;
  const picker = $('activeAccount');
  picker.disabled = true;
  const views = document.querySelectorAll('[data-view="accounts"], [data-view="dashboard"], [data-view="tasks"]');
  views.forEach(view => { view.inert = true; });
  try {
    const result = await operation(idOverride || accountId);
    if (!result || result.error || result.ok === false) {
      toast(result?.error || result?.reason || '操作失败', 'error');
      return false;
    }
    apply(result);
    if (message) toast(message, 'success');
    return true;
  } catch {
    toast('操作失败，请重试', 'error');
    return false;
  } finally {
    accountChanging = false;
    picker.value = accountId;
    picker.disabled = false;
    views.forEach(view => { view.inert = false; });
    pendingEvents.splice(0).forEach(onEvent);
    if (els.engineStatus.dataset.status === 'loading') restoreEngineStatus();
  }
}

function loginFromCard(id) {
  if (id === accountId) {
    runAccountAction(accId => window.api.startLogin(accId), () => {}, '请在登录窗口扫码');
    return;
  }
  // 登录绑定当前账号引擎会话：先切到该账号再弹登录窗
  runAccountAction(() => window.api.changeAccount('select', id), applyAccount)
    .then(ok => { if (ok) runAccountAction(accId => window.api.startLogin(accId), () => {}, '请在登录窗口扫码'); });
}

let dialogTargetId = null;

function openAccountDialog(id) {
  dialogTargetId = id || null;
  const input = $('accountInput');
  $('accountDialogTitle').textContent = '重命名账号';
  input.value = accountsCache.find(a => a.id === id)?.name || '';
  input.setCustomValidity('');
  $('accountDialog').showModal();
  input.select();
}

function bindAccountButtons() {
  const picker = $('activeAccount');
  const dialog = $('accountDialog');
  const input = $('accountInput');
  picker.addEventListener('change', () => {
    if (picker.value !== accountId) runAccountAction(() => window.api.changeAccount('select', picker.value), applyAccount);
  });
  $('btnAddAccount').addEventListener('click', () => {
    // 不用填写名字：直接添加占位账号，引擎就绪后自动用抖音昵称命名
    runAccountAction(() => window.api.changeAccount('add'), applyAccount, '账号已添加');
  });
  // 任务页账号侧栏 收起 / 展开
  $('btnTasksSide').addEventListener('click', () => {
    const layout = document.querySelector('.tasks-layout');
    if (!layout) return;
    const collapsed = layout.classList.toggle('collapsed');
    $('btnTasksSide').textContent = collapsed ? '»' : '«';
  });
  $('cancelAccountDialog').addEventListener('click', () => dialog.close());
  input.addEventListener('input', () => input.setCustomValidity(''));
  $('accountForm').addEventListener('submit', async event => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) {
      input.setCustomValidity('请输入账号名称');
      input.reportValidity();
      return;
    }
    if (await runAccountAction(() => window.api.changeAccount('rename', { id: dialogTargetId, name }), refreshAccountView, '已重命名')) {
      dialog.close();
    }
  });
}

/* 账号卡片事件委托：卡片是动态重建的，统一在容器上监听 */
function bindAccountCards() {
  const wrap = $('accountCards');
  wrap.addEventListener('click', e => {
    const btn = e.target.closest('[data-card-action]');
    if (!btn) return;
    const action = btn.dataset.cardAction;
    const id = btn.dataset.id || accountId;
    switch (action) {
      case 'select':
        if (id !== accountId) runAccountAction(() => window.api.changeAccount('select', id), applyAccount);
        break;
      case 'rename':
        openAccountDialog(id);
        break;
      case 'remove':
        confirmDialog('移除账号', `移除「${accountNameOf(id) === '系统' ? '该账号' : accountNameOf(id)}」及其本地数据？`, '移除')
          .then(ok => { if (ok) runAccountAction(() => window.api.changeAccount('remove', { id }), applyAccount, '账号已移除'); });
        break;
      case 'login':
        loginFromCard(id);
        break;
      case 'save-cookie': {
        const str = cardEl(id)?.querySelector('.cookie-input')?.value.trim() || '';
        if (!str) { toast('请先粘贴 Cookie', 'error'); break; }
        if (id === accountId) {
          runAccountAction(accId => window.api.saveCookie(str, accId), result => {
            setCardCookieChip(accountId, result.loggedIn);
            toast(`已保存 ${result.count} 个 Cookie`, 'success');
          });
        } else {
          runAccountAction(accId => window.api.saveCookie(str, accId), result => {
            setCardCookieChip(id, result.loggedIn);
            toast(result.loggedIn ? `已保存 ${result.count} 个 Cookie` : 'Cookie 无效：缺少 sessionid', result.loggedIn ? 'success' : 'error');
          }, '', id);
        }
        break;
      }
      case 'clear-cookie':
        runAccountAction(accId => window.api.clearCookie(accId), applyAccount, 'Cookie 已清除', id);
        break;
      case 'fetch-users':
        fetchUsers(id);
        break;
      case 'select-all':
        if (id === accountId) {
          els.userCheckList.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = true; });
          syncSelectedFromDom();
        } else {
          cardEl(id)?.querySelectorAll('.user-check-list input[type="checkbox"]').forEach(cb => { cb.checked = true; });
          syncCardSelection(id);
        }
        break;
      case 'select-none':
        if (id === accountId) {
          els.userCheckList.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = false; });
          syncSelectedFromDom();
        } else {
          cardEl(id)?.querySelectorAll('.user-check-list input[type="checkbox"]').forEach(cb => { cb.checked = false; });
          syncCardSelection(id);
        }
        break;
      case 'add-user':
        if (id === accountId) addManualUsers(); else addCardUsers(id);
        break;
    }
  });
  // 好友勾选（事件委托，适配各账号卡片）
  wrap.addEventListener('change', e => {
    if (!e.target.matches('.user-check-list input[type="checkbox"]')) return;
    const card = e.target.closest('.account-card');
    const id = card?.dataset.id;
    if (!id) return;
    if (id === accountId) syncSelectedFromDom(); else syncCardSelection(id);
  });
  wrap.addEventListener('keydown', e => {
    if (!e.target.classList?.contains('user-manual-input') || e.key !== 'Enter') return;
    e.preventDefault();
    const id = e.target.closest('.account-card')?.dataset.id || accountId;
    if (id === accountId) addManualUsers(); else addCardUsers(id);
  });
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

/* 应用内确认弹窗（替代原生 confirm） */
function confirmDialog(title, text, okLabel = '确定') {
  return new Promise(resolve => {
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    $('confirmOk').textContent = okLabel;
    const modal = els.confirmModal;
    modal.hidden = false;
    gsap.fromTo(modal, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2, ease: 'power2.out' });
    gsap.fromTo(modal.querySelector('.modal'), { y: 14, scale: 0.97 }, { y: 0, scale: 1, duration: 0.26, ease: 'back.out(1.4)' });
    const done = result => {
      document.removeEventListener('keydown', onKey);
      modal.hidden = true;
      resolve(result);
    };
    const onKey = e => { if (e.key === 'Escape') done(false); };
    document.addEventListener('keydown', onKey);
    $('confirmOk').onclick = () => done(true);
    $('confirmCancel').onclick = () => done(false);
    modal.onclick = e => { if (e.target === modal) done(false); };
    setTimeout(() => $('confirmOk').focus(), 60);
  });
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
  lastFailedUrl = null;
  els.updateOfficial.hidden = true;
  els.updateNow.hidden = false;
  els.updateNow.textContent = '现在更新';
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
  // 重置下载状态与按钮区（新弹窗永远从「未开始」进入）
  uiDownloadState = 'idle';
  els.updateProgress.hidden = true;
  els.updateProgressBar.classList.remove('indeterminate');
  els.updateProgressBar.style.width = '0';
  els.updateProgressText.classList.remove('error');
  els.updateNow.textContent = '现在更新';
  els.updateModal.hidden = false;
  renderUpdateChrome();
  gsap.fromTo(els.updateModal, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2, ease: 'power2.out' });
  gsap.fromTo(els.updateModal.querySelector('.modal'), { y: 16, scale: 0.97 }, { y: 0, scale: 1, duration: 0.3, ease: 'back.out(1.4)' });
  setTimeout(() => { if (!els.updateNow.hidden) els.updateNow.focus(); }, 60);
}

/* 下载状态机：idle=未开始/失败恢复，downloading=下载进行中，installing=替换重启中。
   按钮与进度区的显隐只由这里决定，避免事件乱序把「现在更新」带回来 */
let uiDownloadState = 'idle';
let lastFailedUrl = null; // 更新失败时主进程给出的官网下载页
function renderUpdateChrome() {
  const d = uiDownloadState;
  els.updateCancel.textContent = d === 'idle' ? '取消' : '取消下载';
  els.updateLater.textContent = d === 'idle' ? '休息时更新' : '后台更新';
  els.updateNow.hidden = d !== 'idle';
  if (d === 'idle') {
    els.updateChangelog.hidden = false;
    els.updateProgress.hidden = true;
    els.updateChoices.hidden = false;
  } else {
    els.updateChangelog.hidden = true;
    els.updateProgress.hidden = false;
    els.updateChoices.hidden = false;
  }
}

/** 进入下载态（点击「现在更新」后） */
function enterDownloadingUI() {
  uiDownloadState = 'downloading';
  els.updateProgressBar.classList.remove('indeterminate');
  els.updateProgressBar.style.width = '0';
  els.updateProgressText.classList.remove('error');
  els.updateProgressText.textContent = '准备下载…';
  renderUpdateChrome();
}

function applyUpdateProgress(p) {
  if (!p || !p.stage) return;
  if (p.stage === 'probe' || p.stage === 'download') {
    if (uiDownloadState !== 'installing') uiDownloadState = 'downloading';
    renderUpdateChrome();
    if (p.stage === 'probe') {
      // 测速阶段没有进度可量化，用流动动画占位
      els.updateProgressBar.classList.add('indeterminate');
      els.updateProgressBar.style.width = '100%';
      els.updateProgressText.classList.remove('error');
      els.updateProgressText.textContent = p.message || '正在选择最快下载节点…';
    } else {
      els.updateProgressBar.classList.remove('indeterminate');
      els.updateProgressBar.style.width = `${Math.max(2, Math.min(100, p.percent || 0))}%`;
      els.updateProgressText.classList.remove('error');
      els.updateProgressText.textContent = p.message || '正在下载…';
    }
  } else if (p.stage === 'verify') {
    els.updateProgressBar.classList.remove('indeterminate');
    els.updateProgressBar.style.width = '100%';
    els.updateProgressText.classList.remove('error');
    els.updateProgressText.textContent = p.message || '校验安装包完整性…';
  } else if (p.stage === 'install') {
    uiDownloadState = 'installing';
    renderUpdateChrome();
    els.updateProgressBar.classList.remove('indeterminate');
    els.updateProgressBar.style.width = '100%';
    els.updateProgressText.classList.remove('error');
    els.updateProgressText.textContent = p.message || '正在替换程序文件，稍后自动重启…';
  } else if (p.stage === 'error') {
    uiDownloadState = 'idle';
    renderUpdateChrome();
    els.updateProgressText.classList.add('error');
    els.updateProgressText.textContent = p.message || '更新失败';
    els.updateNow.textContent = '重试更新';
    // 站内线路全走不通：亮出「前往官网下载」按钮（URL 由主进程在 update-failed 事件里给出）
    els.updateOfficial.hidden = !lastFailedUrl;
  } else {
    els.updateOfficial.hidden = true;
    lastFailedUrl = null;
  }
}

function hideUpdateModal() {
  gsap.to(els.updateModal, { autoAlpha: 0, duration: 0.16, ease: 'power2.in', onComplete: () => { els.updateModal.hidden = true; } });
}

async function handleVersionClick() {
  // 已升级到同版本后，残留的更新信息直接丢弃，绝不能再弹「发现新版本」
  if (pendingUpdateInfo) {
    if (pendingUpdateInfo.version && pendingUpdateInfo.version !== appVersion) {
      return showUpdateModal(pendingUpdateInfo);
    }
    pendingUpdateInfo = null;
  }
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

/* 主题：应用内自定义下拉（原生 select 弹出层会超出窗口） */
function syncThemeMenu() {
  const triggerText = $('themeTriggerText');
  const pop = $('themePop');
  if (!triggerText || !pop) return;
  const sel = els.setTheme;
  triggerText.textContent = sel.options[sel.selectedIndex]?.text || '';
  pop.querySelectorAll('.select-item').forEach(item => item.classList.toggle('active', item.dataset.value === sel.value));
}

function bindThemeMenu() {
  const trigger = $('themeTrigger');
  const pop = $('themePop');
  if (!trigger || !pop) return;
  [...els.setTheme.options].forEach(opt => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'select-item';
    item.dataset.value = opt.value;
    item.textContent = opt.textContent;
    pop.appendChild(item);
  });
  const setPop = open => {
    pop.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
  };
  trigger.addEventListener('click', e => {
    e.stopPropagation();
    setPop(pop.hidden);
  });
  pop.addEventListener('click', e => {
    const item = e.target.closest('.select-item');
    if (!item) return;
    if (item.dataset.value !== els.setTheme.value) {
      els.setTheme.value = item.dataset.value;
      els.setTheme.dispatchEvent(new Event('change'));
    }
    setPop(false);
  });
  document.addEventListener('click', e => {
    if (!pop.hidden && !e.target.closest('#themeMenu')) setPop(false);
  });
  syncThemeMenu();
}

/* ---------------- Events ---------------- */
function onEvent(event) {
  const { type, data, accountId: source } = event;
  // 各账号引擎同时运行：日志全部进同一个日志流，用账号前缀区分
  if (type === 'log') {
    if (accountChanging || !accountId) { pendingEvents.push(event); return; }
    addLog({ ...data, account: source ? accountNameOf(source) : '系统' });
    return;
  }
  // 自动昵称识别对所有账号生效
  if (type === 'account-renamed') {
    if (data && data.id && data.name) {
      for (const a of accountsCache) if (a.id === data.id) a.name = data.name;
      if (lastState) for (const a of lastState.accounts) if (a.id === data.id) a.name = data.name;
      const stateForRender = lastState || { accounts: accountsCache, id: accountId };
      renderAccountPicker(stateForRender);
      renderAccountCards(stateForRender);
      renderTasksAccounts();
    }
    return;
  }
  if (source && (accountChanging || !accountId)) {
    pendingEvents.push(event);
    return;
  }
  if (source && source !== accountId) return;
  switch (type) {
    case 'close-request':
      showCloseModal(data);
      break;
    case 'update-available':
      showUpdateModal(data);
      break;
    case 'update-progress':
      applyUpdateProgress(data);
      break;
    case 'update-failed':
      // 站内更新失败：给出官网下载入口，用户手动下载也安全（GitHub 官方资产）
      lastFailedUrl = (data && data.url) || null;
      break;
    case 'update-applied':
      // 程序即将退出并由新版本接管，仅保留状态展示
      applyUpdateProgress({ stage: 'install', message: '更新完成，正在重启…' });
      break;
    case 'upgrade-done':
      // 自更新重启成功后的完成提示（便携版直接顶替原路径，无需任何后续操作）
      pendingUpdateInfo = null;
      toast(`已成功升级到 v${data && data.version ? data.version : ''}`, 'success');
      break;
    case 'ready': {
      const cfg = normalizeConfig(data && data.config);
      if (taskAccountId === accountId) {
        taskLoadedConfig = cfg;
        fillTaskForm(cfg);
        selectedTargets = String(cfg.targetUsernames || '').split('\n').map(u => u.trim()).filter(Boolean);
        renderUserList();
      }
      renderStats(data);
      setEngineStatus('injected');
      if (resumeNeeded) {
        cmd('pause');
        toast('上次任务已中断，请点击「立即发送」继续', 'error');
      }
      scheduleFetchUsers();
      // 其他账号引擎也已就绪：静默预取各自好友列表
      accountsCache.filter(a => a.id !== accountId && a.engineRunning).forEach(a => {
        setTimeout(() => fetchUsers(a.id, true), 3500);
      });
      break;
    }
    case 'engine-status':
      setEngineStatus(data && data.status);
      break;
    case 'log':
      addLog({ ...data, account: source ? accountNameOf(source) : '系统' });
      break;
    case 'state':
      if (data) { snapshot.state = data.to; renderStats(snapshot); }
      break;
    case 'sent':
      if (data?.sendHistory) {
        sendHistory = data.sendHistory;
        renderHeatmap();
      }
      refreshSnapshot();
      break;
    case 'failed':
    case 'done':
      refreshSnapshot();
      if (type === 'done' && data && data.status === 'success') toast('今日续火全部完成', 'success');
      break;
    case 'notification':
      toast(data && (data.text || data.title) || '通知');
      break;
    case 'login-done': {
      const ta = cardEl(accountId)?.querySelector('.cookie-input');
      if (ta) ta.value = data && data.cookie ? data.cookie : '';
      setCardCookieChip(accountId, true);
      toast('登录成功，Cookie 已自动获取，正在启动引擎…', 'success');
      break;
    }
    case 'error':
      toast((data && data.msg) || '错误', 'error');
      break;
  }
}

/* ---------------- Buttons ---------------- */
function bindButtons() {
  bindAccountButtons();
  bindAccountCards();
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

  $('btnSaveConfig').addEventListener('click', async () => {
    const targets = taskAccountId === accountId ? selectedTargets : taskTargets;
    const cfg = {
      targetUsernames: targets.join('\n'),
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
    await saveConfig(cfg, '配置已保存');
  });

  const applySendMode = () => {
    const mode = els.cfgModeRandom.checked ? 'random' : 'sequential';
    saveConfig({ multiUserMode: mode }, mode === 'random' ? '已切换为随机发送' : '已切换为顺序发送');
  };
  els.cfgModeSequential.addEventListener('change', applySendMode);
  els.cfgModeRandom.addEventListener('change', applySendMode);

  $('btnToggleEngine').addEventListener('click', () => {
    const running = ['loading', 'injected', 'running'].includes(els.engineStatus.dataset.status);
    runAccountAction(id => running ? window.api.stopEngine(id) : window.api.startEngine(id), () => {
      accountRevision++;
      userFetchBusy = false;
      if (running) setEngineStatus('stopped');
      else setEngineStatus('loading');
    });
  });
  $('btnToggleAutoSend').addEventListener('click', () => {
    const autoSendEnabled = snapshot.autoSendEnabled === false;
    els.cfgAutoSend.checked = autoSendEnabled;
    // 控制台的快捷开关始终作用于当前运行的账号
    saveConfig({ autoSendEnabled }, undefined, accountId);
  });
  $('btnTogglePause').addEventListener('click', async () => {
    await cmd(snapshot.paused ? 'resume' : 'pause');
    refreshSnapshot();
  });
  $('btnSendNow').addEventListener('click', async () => {
    const btn = $('btnSendNow');
    if (btn.disabled || accountChanging || !accountId) return;
    const revision = accountRevision;
    btn.disabled = true;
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
      .map(e => `${e.querySelector('.acct')?.textContent || ''} ${e.querySelector('.t').textContent} ${e.querySelector('[class^="lv-"]:not(.t)')?.textContent || ''}`)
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
  bindThemeMenu();
  els.setTheme.addEventListener('change', async () => {
    syncThemeMenu();
    applyTheme(els.setTheme.value);
    await window.api.secureSet('theme', els.setTheme.value);
    toast('主题已切换');
  });
  els.notifyMode.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', async () => {
      els.notifyMode.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      await window.api.secureSet('notifyMode', btn.dataset.value);
      toast('通知设置已保存');
    });
  });
  els.versionFoot.addEventListener('click', handleVersionClick);
  els.versionFoot.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleVersionClick(); }
  });
  els.updateNow.addEventListener('click', async () => {
    // 应用内直更：立即进入下载态（取消下载 / 后台更新），结果经 'update-progress' 事件推送
    const r = await window.api.updateAction('now');
    if (r && r.started) {
      enterDownloadingUI();
    } else {
      toast('没有待处理的更新，请先点击检查更新', 'error');
      hideUpdateModal();
    }
  });
  els.updateOfficial.addEventListener('click', () => {
    if (!lastFailedUrl) return;
    window.api.openExternal(lastFailedUrl);
    toast('已打开 GitHub 发布页，下载后替换原程序即可');
  });
  els.updateLater.addEventListener('click', async () => {
    if (uiDownloadState === 'downloading') {
      // 后台更新：下载继续，完成后自动替换并重启
      hideUpdateModal();
      toast('更新将在后台继续，完成后自动替换并重启');
      return;
    }
    await window.api.updateAction('later');
    hideUpdateModal();
    toast('已排期：空闲 5 分钟后自动更新，若正在续火则等本次完成');
  });
  els.updateCancel.addEventListener('click', async () => {
    if (uiDownloadState === 'downloading') {
      // 取消下载：中断本次下载，弹窗恢复为初始三按钮态
      await window.api.updateAction('cancel-download');
      uiDownloadState = 'idle';
      els.updateNow.textContent = '现在更新';
      renderUpdateChrome();
      toast('已取消下载，可随时重新开始');
      return;
    }
    await window.api.updateAction('cancel');
    hideUpdateModal();
    toast('已取消，可点击左下角版本号再次打开');
  });
  $('btnResetData').addEventListener('click', async () => {
    if (!await confirmDialog('清除本地数据', '清除当前账号的本地数据？需要重新登录并重新选择好友。', '清除')) return;
    runAccountAction(id => window.api.clearCookie(id, true), applyAccount, '当前账号数据已清除');
  });
}

/* ---------------- Init ---------------- */
async function init() {
  clearLogView();
  window.api.onEvent(onEvent);
  // 版本号 + 是否有待处理的更新（启动弹窗，优先级最高）
  const bootState = await window.api.getState();
  applyAccount(bootState);
  pendingEvents.splice(0).forEach(onEvent);
  if (bootState.engineRunning) restoreEngineStatus();
  setVersion(bootState.version);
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
  syncThemeMenu();

  const notifyMode = await window.api.secureGet('notifyMode');
  const mode = notifyMode || 'all';
  els.notifyMode.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.value === mode));

  const autoStart = await window.api.secureGet('autoStartEngine');
  els.setAutoStart.checked = autoStart === null ? true : !!autoStart;
  const debugEngine = await window.api.secureGet('debugEngine');
  els.setHeadless.checked = debugEngine === null ? true : !debugEngine;

  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    gsap.fromTo('.nav-item', { opacity: 0, x: 12 }, { opacity: 1, x: 0, duration: 0.35, stagger: 0.04, ease: 'power2.out' });
    gsap.fromTo('.view.active', { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out' });
  }
}

init();
