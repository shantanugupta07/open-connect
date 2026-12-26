const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  Notification,
  protocol,
  session,
  shell,
  systemPreferences,
  Tray,
} = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Emit real LAN IP ICE candidates instead of .local mDNS hostnames so LAN calls & P2P work across Windows/Linux
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');

// Register custom app:// scheme as a secure context (required for WebRTC, getUserMedia, getDisplayMedia)
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow = null;
let tray = null;
let isQuitting = false;
let helperProcess = null;
let controlArmed = false;
const openP2pStreams = new Map(); // transferId -> { filePath, stream }

function restoreAndFocusWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

function createApplicationMenu() {
  if (process.platform !== 'darwin') return;
  const template = [
    { role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createSystemTray() {
  const iconPath = path.join(__dirname, '..', 'src-tauri', 'icons', 'icon.png');
  if (!fs.existsSync(iconPath)) return;
  try {
    const size = process.platform === 'darwin' ? 18 : 22;
    const icon = nativeImage.createFromPath(iconPath).resize({ width: size, height: size });
    tray = new Tray(icon);
    tray.setToolTip('Open-Connect');
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Open Open-Connect',
        click: () => restoreAndFocusWindow(),
      },
      { type: 'separator' },
      {
        label: 'Quit Open-Connect',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(contextMenu);
    if (process.platform !== 'darwin') {
      tray.on('click', () => restoreAndFocusWindow());
    }
  } catch (err) {
    console.warn('[Open-Connect] System tray unavailable:', err.message);
    tray = null;
  }
}

function closeAllP2pStreams() {
  for (const [id, entry] of openP2pStreams.entries()) {
    openP2pStreams.delete(id);
    try {
      entry.stream.destroy();
      if (fs.existsSync(entry.filePath)) fs.unlinkSync(entry.filePath);
    } catch {
      // ignore
    }
  }
}

function resolveHelperPath() {
  const binaryName =
    process.platform === 'win32'
      ? 'open-connect-input-helper.exe'
      : 'open-connect-input-helper';

  if (app.isPackaged) {
    return path.join(process.resourcesPath, binaryName);
  }
  return path.join(
    __dirname,
    '..',
    'src-tauri',
    'target',
    'release',
    binaryName
  );
}

function stopHelper() {
  controlArmed = false;
  if (helperProcess) {
    try {
      helperProcess.stdin?.end();
      helperProcess.kill('SIGKILL');
    } catch {
      // ignore
    }
    helperProcess = null;
  }
}

function startHelper() {
  stopHelper();
  if (process.platform === 'darwin') {
    const trusted = systemPreferences.isTrustedAccessibilityClient(true);
    if (!trusted) {
      console.warn(
        '[Open-Connect] macOS Accessibility permission required for remote control. ' +
          'Enable Open-Connect under System Settings -> Privacy & Security -> Accessibility.'
      );
      return false;
    }
  }
  const helperPath = resolveHelperPath();
  if (!fs.existsSync(helperPath)) {
    console.error('[Open-Connect] Input helper binary not found:', helperPath);
    return false;
  }
  const child = spawn(helperPath, [], {
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  child.stderr?.on('data', (chunk) => {
    console.warn('[InputHelper]', chunk.toString().trim());
  });
  child.on('exit', () => {
    if (helperProcess === child) {
      helperProcess = null;
      controlArmed = false;
    }
  });
  helperProcess = child;
  controlArmed = true;
  return true;
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'src-tauri', 'icons', 'icon.png');

  mainWindow = new BrowserWindow({
    title: 'Open-Connect',
    width: 1200,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting && tray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    stopHelper();
    mainWindow = null;
  });

  const devUrl = process.env.ELECTRON_DEV_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadURL('app://localhost/');
  }
}

app.whenReady().then(() => {
  const distDir = path.join(__dirname, '..', 'dist');

  // Serve Vite production build via secure app://localhost origin
  protocol.handle('app', (request) => {
    const reqUrl = new URL(request.url);
    let relPath = decodeURIComponent(reqUrl.pathname);
    if (relPath === '/' || relPath === '') {
      relPath = '/index.html';
    }
    const candidate = path.normalize(path.join(distDir, relPath));
    const safePath =
      candidate.startsWith(distDir) &&
      fs.existsSync(candidate) &&
      fs.statSync(candidate).isFile()
        ? candidate
        : path.join(distDir, 'index.html');
    return net.fetch(pathToFileURL(safePath).toString());
  });

  // Grant WebRTC media & notification permissions cleanly inside desktop app
  const allowedPermissions = new Set([
    'media',
    'mediaKeySystem',
    'display-capture',
    'audioCapture',
    'videoCapture',
    'notifications',
    'clipboard-read',
    'clipboard-sanitized-write',
  ]);
  session.defaultSession.setPermissionRequestHandler(
    async (_webContents, permission, callback) => {
      if (!allowedPermissions.has(permission)) {
        callback(false);
        return;
      }
      if (process.platform === 'darwin') {
        try {
          if (permission === 'media' || permission === 'audioCapture') {
            if (systemPreferences.getMediaAccessStatus('microphone') === 'not-determined') {
              await systemPreferences.askForMediaAccess('microphone');
            }
          }
          if (permission === 'media' || permission === 'videoCapture') {
            if (systemPreferences.getMediaAccessStatus('camera') === 'not-determined') {
              await systemPreferences.askForMediaAccess('camera');
            }
          }
        } catch (err) {
          console.warn('[Open-Connect] macOS media permission prompt failed:', err.message);
        }
      }
      callback(true);
    }
  );
  session.defaultSession.setPermissionCheckHandler(
    (_webContents, permission) => allowedPermissions.has(permission)
  );

  // Enable navigator.mediaDevices.getDisplayMedia() for primary screen sharing
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        if (process.platform === 'darwin') {
          const screenStatus = systemPreferences.getMediaAccessStatus('screen');
          if (screenStatus === 'denied' || screenStatus === 'restricted') {
            console.warn(
              '[Open-Connect] macOS Screen Recording permission denied. ' +
                'Enable Open-Connect under System Settings -> Privacy & Security -> Screen & System Audio Recording.'
            );
          }
        }
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
        });
        const primary = sources[0];
        if (primary) {
          // Electron supports 'loopback' display audio on Windows (WASAPI) and macOS 13+ (ScreenCaptureKit);
          // Linux uses PulseAudio/PipeWire Monitor sink fallback
          if (process.platform === 'win32' || process.platform === 'darwin') {
            callback({ video: primary, audio: 'loopback' });
          } else {
            callback({ video: primary });
          }
        } else {
          callback({});
        }
      } catch (err) {
        console.error('[Open-Connect] desktopCapturer failed:', err);
        callback({});
      }
    }
  );

  // IPC: Arm / disarm native OS input helper
  ipcMain.handle('openconnect:set-control-armed', (_event, armed) => {
    if (armed) {
      startHelper();
    } else {
      stopHelper();
    }
  });

  // IPC: Forward remote input event over persistent stdin pipe
  ipcMain.on('openconnect:inject-remote-input', (_event, payload) => {
    if (!controlArmed || !helperProcess || !helperProcess.stdin?.writable) {
      return;
    }
    try {
      helperProcess.stdin.write(`${JSON.stringify(payload)}\n`);
    } catch {
      // ignore broken pipe
    }
  });

  // IPC: Direct-to-disk P2P file streaming (zero RAM buffering for multi-GB files)
  ipcMain.handle('openconnect:p2p-file-open', async (_event, { transferId, fileName }) => {
    const safeName = path.basename(fileName || 'download.bin').replace(/[<>:"/\\|?*\0]/g, '_');
    const defaultPath = path.join(app.getPath('downloads'), safeName);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save P2P File',
      defaultPath,
    });
    if (result.canceled || !result.filePath) {
      return null;
    }
    const stream = fs.createWriteStream(result.filePath);
    openP2pStreams.set(transferId, { filePath: result.filePath, stream });
    return result.filePath;
  });

  ipcMain.handle('openconnect:p2p-file-write', (_event, { transferId, chunk }) => {
    const entry = openP2pStreams.get(transferId);
    if (!entry) return false;
    const buf = Buffer.from(chunk);
    const ok = entry.stream.write(buf);
    if (ok) return true;
    return new Promise((resolve) => {
      entry.stream.once('drain', () => resolve(true));
      entry.stream.once('error', () => resolve(false));
    });
  });

  ipcMain.handle('openconnect:p2p-file-finish', (_event, { transferId }) => {
    const entry = openP2pStreams.get(transferId);
    if (!entry) return null;
    openP2pStreams.delete(transferId);
    return new Promise((resolve, reject) => {
      entry.stream.end(() => resolve(entry.filePath));
      entry.stream.once('error', reject);
    });
  });

  ipcMain.handle('openconnect:p2p-file-abort', (_event, { transferId }) => {
    const entry = openP2pStreams.get(transferId);
    if (!entry) return;
    openP2pStreams.delete(transferId);
    try {
      entry.stream.destroy();
      if (fs.existsSync(entry.filePath)) fs.unlinkSync(entry.filePath);
    } catch {
      // ignore
    }
  });

  ipcMain.handle('openconnect:p2p-reveal-file', (_event, { filePath }) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  });

  // IPC: Native OS Desktop Notification + click-to-focus
  ipcMain.on('openconnect:show-notification', (_event, { title, body, channelId }) => {
    if (!Notification.isSupported()) return;
    const iconPath = path.join(__dirname, '..', 'src-tauri', 'icons', 'icon.png');
    const notif = new Notification({
      title: title || 'Open-Connect',
      body: body || '',
      icon: fs.existsSync(iconPath) ? iconPath : undefined,
      silent: true,
    });
    notif.on('click', () => {
      restoreAndFocusWindow();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('openconnect:notification-click', channelId);
      }
    });
    notif.show();
  });

  ipcMain.handle('openconnect:focus-window', () => {
    restoreAndFocusWindow();
  });

  // Global panic kill-switch: Ctrl+Shift+Escape (and Cmd+Shift+Escape on macOS) immediately kills helper & notifies UI
  const triggerPanicStop = () => {
    stopHelper();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('openconnect:panic-stop');
    }
  };
  globalShortcut.register('CommandOrControl+Shift+Escape', triggerPanicStop);
  if (process.platform === 'darwin') {
    globalShortcut.register('Control+Shift+Escape', triggerPanicStop);
  }

  createApplicationMenu();
  createWindow();
  createSystemTray();

  app.on('activate', () => {
    restoreAndFocusWindow();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  stopHelper();
  closeAllP2pStreams();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopHelper();
});

app.on('window-all-closed', () => {
  stopHelper();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
