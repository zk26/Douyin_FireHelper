'use strict';

// 控制面板窗口预加载：暴露受控的 IPC API 给渲染进程。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getState: () => ipcRenderer.invoke('get-state'),
  saveCookie: str => ipcRenderer.invoke('save-cookie', str),
  getCookie: () => ipcRenderer.invoke('get-cookie'),
  clearCookie: () => ipcRenderer.invoke('clear-cookie'),
  startLogin: () => ipcRenderer.invoke('start-login'),
  finishLogin: () => ipcRenderer.invoke('finish-login'),
  startEngine: () => ipcRenderer.invoke('start-engine'),
  stopEngine: () => ipcRenderer.invoke('stop-engine'),
  engineCommand: (cmd, args) => ipcRenderer.invoke('engine-command', cmd, args),
  secureGet: key => ipcRenderer.invoke('store-get', key),
  secureSet: (key, value) => ipcRenderer.invoke('store-set', key, value),
  getCloseBehavior: () => ipcRenderer.invoke('get-close-behavior'),
  closeAction: (action, remember) => ipcRenderer.invoke('close-action', action, remember),
  setDebugMode: enabled => ipcRenderer.invoke('set-debug-mode', enabled),
  updateCheck: () => ipcRenderer.invoke('update-check'),
  updateAction: action => ipcRenderer.invoke('update-action', action),
  onEvent: cb => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('ui:event', handler);
    return () => ipcRenderer.removeListener('ui:event', handler);
  },
});
