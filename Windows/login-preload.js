'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('loginApi', {
  reportRect: (rect) => ipcRenderer.send('login-rect', rect),
  onStatus: (cb) => ipcRenderer.on('login-status', (_e, status) => cb(status)),
  retry: () => ipcRenderer.invoke('login-retry'),
});
