const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__OPEN_CONNECT_ELECTRON__', {
  setControlArmed: (armed) =>
    ipcRenderer.invoke('openconnect:set-control-armed', Boolean(armed)),
  injectRemoteInput: (event) =>
    ipcRenderer.send('openconnect:inject-remote-input', event),
  onPanicStop: (handler) => {
    const listener = () => handler();
    ipcRenderer.on('openconnect:panic-stop', listener);
    return () => ipcRenderer.removeListener('openconnect:panic-stop', listener);
  },
  showNotification: (payload) =>
    ipcRenderer.send('openconnect:show-notification', payload),
  onNotificationClick: (handler) => {
    const listener = (_event, channelId) => handler(channelId);
    ipcRenderer.on('openconnect:notification-click', listener);
    return () => ipcRenderer.removeListener('openconnect:notification-click', listener);
  },
  focusWindow: () => ipcRenderer.invoke('openconnect:focus-window'),
  p2pFileOpen: (transferId, fileName) =>
    ipcRenderer.invoke('openconnect:p2p-file-open', { transferId, fileName }),
  p2pFileWrite: (transferId, chunk) =>
    ipcRenderer.invoke('openconnect:p2p-file-write', { transferId, chunk }),
  p2pFileFinish: (transferId) =>
    ipcRenderer.invoke('openconnect:p2p-file-finish', { transferId }),
  p2pFileAbort: (transferId) =>
    ipcRenderer.invoke('openconnect:p2p-file-abort', { transferId }),
  p2pRevealFile: (filePath) =>
    ipcRenderer.invoke('openconnect:p2p-reveal-file', { filePath }),
});
