'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// 预加载脚本比渲染层 JS 更早运行：缓存最新状态，onStatus 注册时立即回放，
// 避免主进程先发出的 loading/ready 事件在页面脚本接管前丢失。
let lastStatus = 'loading';
const listeners = new Set();
ipcRenderer.on('login-status', (_e, status) => {
  lastStatus = status;
  for (const cb of listeners) cb(status);
});

contextBridge.exposeInMainWorld('loginApi', {
  reportRect: (rect) => ipcRenderer.send('login-rect', rect),
  onStatus: (cb) => {
    listeners.add(cb);
    cb(lastStatus);
    return () => listeners.delete(cb);
  },
  retry: () => ipcRenderer.invoke('login-retry'),
});
