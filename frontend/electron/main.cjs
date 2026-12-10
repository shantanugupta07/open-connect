const {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  net,
  protocol,
  session,
} = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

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
let helperProcess = null;
let controlArmed = false;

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
    },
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
    (_webContents, permission, callback) => {
      callback(allowedPermissions.has(permission));
    }
  );
  session.defaultSession.setPermissionCheckHandler(
    (_webContents, permission) => allowedPermissions.has(permission)
  );

  // Enable navigator.mediaDevices.getDisplayMedia() for primary screen sharing
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
        });
        const primary = sources[0];
        if (primary) {
          callback({ video: primary });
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

  // Global panic kill-switch: Ctrl+Shift+Escape immediately kills helper & notifies UI
  globalShortcut.register('CommandOrControl+Shift+Escape', () => {
    stopHelper();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('openconnect:panic-stop');
    }
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  stopHelper();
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
