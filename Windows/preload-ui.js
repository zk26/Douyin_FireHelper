'use strict';

// 控制面板窗口预加载：暴露受控的 IPC API 给渲染进程。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getState: () => ipcRenderer.invoke('get-state'),
  changeAccount: (action, value) => ipcRenderer.invoke('account-change', action, value),
  saveCookie: (str, id) => ipcRenderer.invoke('save-cookie', str, id),
  clearCookie: (id, reset) => ipcRenderer.invoke('clear-cookie', id, reset),
  startLogin: id => ipcRenderer.invoke('start-login', id),
  startEngine: id => ipcRenderer.invoke('start-engine', id),
  stopEngine: id => ipcRenderer.invoke('stop-engine', id),
  engineCommand: (cmd, args, id) => ipcRenderer.invoke('engine-command', cmd, args, id),
  saveConfig: (id, patch) => ipcRenderer.invoke('save-account-config', id, patch),
  secureGet: (key, id) => ipcRenderer.invoke('store-get', key, id),
  secureSet: (key, value, id) => ipcRenderer.invoke('store-set', key, value, id),
  getCloseBehavior: () => ipcRenderer.invoke('get-close-behavior'),
  closeAction: (action, remember) => ipcRenderer.invoke('close-action', action, remember),
  setDebugMode: enabled => ipcRenderer.invoke('set-debug-mode', enabled),
  updateCheck: () => ipcRenderer.invoke('update-check'),
  updateAction: action => ipcRenderer.invoke('update-action', action),
  openExternal: url => ipcRenderer.invoke('open-external', url),
  onEvent: cb => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('ui:event', handler);
    return () => ipcRenderer.removeListener('ui:event', handler);
  },
});
