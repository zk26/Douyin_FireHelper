'use strict';

// 引擎窗口预加载：把宿主桥暴露到页面主世界。
// 页面注入脚本通过 window.__dfhHost.emit(eventName, jsonString) 上报事件。
const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_EVENTS = new Set([
  'ready', 'log', 'state', 'sent', 'failed', 'done', 'error', 'store', 'notification', 'pressEnter',
]);

contextBridge.exposeInMainWorld('__dfhHost', {
  emit: (ev, json) => {
    if (typeof ev !== 'string' || !ALLOWED_EVENTS.has(ev)) return;
    if (typeof json !== 'string' || json.length > 20000) return;
    ipcRenderer.send('engine:event', { ev, json });
  },
});
