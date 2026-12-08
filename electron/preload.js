const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('antigravityApi', {
  platform: process.platform,
  getState: () => ipcRenderer.invoke('app:get-state'),
  pickFile: () => ipcRenderer.invoke('app:pick-file'),
  openExportFolder: () => ipcRenderer.invoke('app:open-export-folder'),
  saveExportAs: () => ipcRenderer.invoke('app:save-export-as'),
  saveSubscription: (item) => ipcRenderer.invoke('sub:save', item),
  deleteSubscription: (id) => ipcRenderer.invoke('sub:delete', id),
  selectSubscription: (id) => ipcRenderer.invoke('sub:select', id),
  startScan: (params) => ipcRenderer.invoke('scan:start', params),
  stopScan: () => ipcRenderer.invoke('scan:stop'),
  startService: (params) => ipcRenderer.invoke('service:start', params),
  switchNode: (name) => ipcRenderer.invoke('service:switch', name),
  stopService: () => ipcRenderer.invoke('service:stop'),
  onEvent: (channel, callback) => {
    const allowed = [
      'scan:start',
      'scan:phase',
      'scan:ping',
      'scan:antigravity',
      'scan:done',
      'scan:error',
      'scan:log',
      'service:update'
    ];
    if (!allowed.includes(channel)) return () => {};
    const handler = (_event, data) => callback(data);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  }
});
