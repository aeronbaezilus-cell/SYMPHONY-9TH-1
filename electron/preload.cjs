const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('symphonyDesktop', {
  isDesktop: true,
  platform: process.platform,
});
