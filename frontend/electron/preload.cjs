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
});
