const { app, BrowserWindow, ipcMain, dialog, Menu, shell, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

// Enable hardware acceleration and WebGL2 / WebGPU optimizations across macOS, Windows, and Linux
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

const openWindows = new Set();
const pendingInitialFiles = [];
const MAX_RECENT_FILES = 12;
let activeSplashController = null;

function getAppVersion() {
  try {
    const pkg = require('../package.json');
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch {
    // Fall back to Electron's app.getVersion()
  }
  return app.getVersion();
}

/**
 * Creates a frameless splash screen window shown during initial app launch.
 */
function createSplashController() {
  const splashPath = path.join(__dirname, 'splash.html');
  if (!fs.existsSync(splashPath)) {
    return null;
  }

  const MIN_SPLASH_MS = 1100;
  const FADE_OUT_MS = 260;
  const MAX_SPLASH_TIMEOUT_MS = 9000;

  const createdAt = Date.now();
  let settled = false;
  let splashLoaded = false;
  let pendingUpdate = null;
  let attachedWin = null;
  let revealDelayTimer = null;
  let fadeTimer = null;
  let fallbackTimer = null;

  const splashWin = new BrowserWindow({
    width: 720,
    height: 405,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    center: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    hasShadow: true,
    backgroundColor: '#00000000',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const clearTimers = () => {
    if (revealDelayTimer) {
      clearTimeout(revealDelayTimer);
      revealDelayTimer = null;
    }
    if (fadeTimer) {
      clearTimeout(fadeTimer);
      fadeTimer = null;
    }
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };

  const runSplashScript = (code) => {
    if (!splashWin || splashWin.isDestroyed()) return;
    splashWin.webContents.executeJavaScript(code).catch(() => {
      // Ignore if splash is already closing
    });
  };

  const setProgress = (percent, statusText) => {
    if (settled || !splashWin || splashWin.isDestroyed()) return;
    if (!splashLoaded) {
      pendingUpdate = { percent, statusText };
      return;
    }
    runSplashScript(
      `window.__updateSplash && window.__updateSplash(${JSON.stringify(percent)}, ${JSON.stringify(statusText || '')});`
    );
  };

  const destroySplash = () => {
    clearTimers();
    if (splashWin && !splashWin.isDestroyed()) {
      splashWin.destroy();
    }
    if (activeSplashController === controller) {
      activeSplashController = null;
    }
  };

  const revealWindow = (win, { immediate = false } = {}) => {
    if (settled) return;
    settled = true;
    clearTimers();

    const targetWin = win || attachedWin;
    const finishAndShow = () => {
      if (targetWin && !targetWin.isDestroyed()) {
        targetWin.show();
        targetWin.focus();
      }
      destroySplash();
    };

    if (immediate || !splashWin || splashWin.isDestroyed()) {
      finishAndShow();
      return;
    }

    const elapsed = Date.now() - createdAt;
    const waitMs = Math.max(0, MIN_SPLASH_MS - elapsed);

    revealDelayTimer = setTimeout(() => {
      revealDelayTimer = null;
      runSplashScript(`window.__finishSplash && window.__finishSplash(${JSON.stringify('Launching Studio...')});`);
      fadeTimer = setTimeout(() => {
        fadeTimer = null;
        finishAndShow();
      }, FADE_OUT_MS);
    }, waitMs);
  };

  splashWin.once('ready-to-show', () => {
    if (!settled && !splashWin.isDestroyed()) {
      splashWin.show();
    }
  });

  splashWin.webContents.once('did-finish-load', () => {
    splashLoaded = true;
    if (pendingUpdate) {
      const { percent, statusText } = pendingUpdate;
      pendingUpdate = null;
      setProgress(percent, statusText);
    }
  });

  splashWin.on('closed', () => {
    clearTimers();
    if (activeSplashController === controller) {
      activeSplashController = null;
    }
  });

  splashWin.loadFile(splashPath, {
    query: { version: getAppVersion() },
  });

  fallbackTimer = setTimeout(() => {
    revealWindow(attachedWin, { immediate: false });
  }, MAX_SPLASH_TIMEOUT_MS);

  const controller = {
    attachWindow: (win) => {
      attachedWin = win;
    },
    setProgress,
    revealWindow,
    closeImmediate: () => {
      settled = true;
      destroySplash();
    },
  };

  activeSplashController = controller;
  return controller;
}

const MIME_MAP = {
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.obj': 'text/plain',
  '.stl': 'application/sla',
  '.ply': 'application/octet-stream',
  '.fbx': 'application/octet-stream',
  '.dae': 'model/vnd.collada+xml',
  '.babylon': 'application/json',
  '.splat': 'application/octet-stream',
  '.spz': 'application/octet-stream',
  '.sog': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.tga': 'image/x-tga',
  '.dds': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
};

const MODEL_EXTENSIONS = new Set([
  '.glb',
  '.gltf',
  '.obj',
  '.stl',
  '.ply',
  '.fbx',
  '.dae',
  '.babylon',
  '.splat',
  '.spz',
  '.sog',
]);

let editorPrefsCache = null;

function getPrefsFilePath() {
  return path.join(app.getPath('userData'), 'mesheditor-prefs.json');
}

function loadEditorPrefs() {
  if (editorPrefsCache) return editorPrefsCache;
  const defaults = {
    lastDirectory: '',
    lastTextureDirectory: '',
    recentFiles: [],
  };
  try {
    const filePath = getPrefsFilePath();
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        editorPrefsCache = {
          lastDirectory: typeof parsed.lastDirectory === 'string' ? parsed.lastDirectory : '',
          lastTextureDirectory: typeof parsed.lastTextureDirectory === 'string' ? parsed.lastTextureDirectory : '',
          recentFiles: Array.isArray(parsed.recentFiles)
            ? parsed.recentFiles
                .filter((item) => item && typeof item.path === 'string' && item.path.trim().length > 0)
                .slice(0, MAX_RECENT_FILES)
                .map((item) => ({
                  path: path.resolve(item.path),
                  name: typeof item.name === 'string' && item.name ? item.name : path.basename(item.path),
                  timestamp: typeof item.timestamp === 'number' ? item.timestamp : Date.now(),
                }))
            : [],
        };
        return editorPrefsCache;
      }
    }
  } catch (err) {
    console.warn('[Electron] Could not read editor preferences:', err?.message || err);
  }
  editorPrefsCache = defaults;
  return editorPrefsCache;
}

function saveEditorPrefs() {
  if (!editorPrefsCache) return;
  try {
    const filePath = getPrefsFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(editorPrefsCache, null, 2), 'utf8');
  } catch (err) {
    console.warn('[Electron] Could not persist editor preferences:', err?.message || err);
  }
}

function getExistingDirectory(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return undefined;
  try {
    if (fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()) {
      return dirPath;
    }
  } catch {
    // Ignore inaccessible paths
  }
  return undefined;
}

function getDefaultDirectory(kind = 'model') {
  const prefs = loadEditorPrefs();
  if (kind === 'texture') {
    return getExistingDirectory(prefs.lastTextureDirectory) || getExistingDirectory(prefs.lastDirectory);
  }
  return getExistingDirectory(prefs.lastDirectory);
}

function rememberDirectoryForFile(filePath, kind = 'model') {
  if (!filePath || typeof filePath !== 'string') return;
  try {
    const dir = path.dirname(path.resolve(filePath));
    if (!dir) return;
    const prefs = loadEditorPrefs();
    if (kind === 'texture') {
      prefs.lastTextureDirectory = dir;
    } else {
      prefs.lastDirectory = dir;
    }
    saveEditorPrefs();
  } catch {
    // Ignore invalid paths
  }
}

function normalizeComparePath(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved;
}

function broadcastRecentFiles(list) {
  for (const win of openWindows) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('recent:updated', list);
    }
  }
}

function getRecentFiles() {
  const prefs = loadEditorPrefs();
  const existing = [];
  let changed = false;
  for (const item of prefs.recentFiles) {
    try {
      if (item.path && fs.existsSync(item.path) && fs.statSync(item.path).isFile()) {
        existing.push(item);
      } else {
        changed = true;
      }
    } catch {
      changed = true;
    }
  }
  if (changed) {
    prefs.recentFiles = existing;
    saveEditorPrefs();
  }
  return existing;
}

function addRecentFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return;
  const ext = path.extname(filePath).toLowerCase();
  if (!MODEL_EXTENSIONS.has(ext)) return;

  const normalized = path.resolve(filePath);
  const compareKey = normalizeComparePath(normalized);
  const prefs = loadEditorPrefs();
  const next = [
    {
      path: normalized,
      name: path.basename(normalized),
      timestamp: Date.now(),
    },
    ...prefs.recentFiles.filter((item) => normalizeComparePath(item.path) !== compareKey),
  ].slice(0, MAX_RECENT_FILES);

  prefs.recentFiles = next;
  saveEditorPrefs();

  if (typeof app.addRecentDocument === 'function' && (process.platform === 'darwin' || process.platform === 'win32')) {
    try {
      app.addRecentDocument(normalized);
    } catch {
      // Ignore OS recent document errors
    }
  }

  if (app.isReady()) {
    createApplicationMenu();
  }
  broadcastRecentFiles(next);
}

function removeRecentFile(filePath) {
  if (!filePath) return;
  const compareKey = normalizeComparePath(filePath);
  const prefs = loadEditorPrefs();
  const next = prefs.recentFiles.filter((item) => normalizeComparePath(item.path) !== compareKey);
  if (next.length !== prefs.recentFiles.length) {
    prefs.recentFiles = next;
    saveEditorPrefs();
    if (app.isReady()) {
      createApplicationMenu();
    }
    broadcastRecentFiles(next);
  }
}

function clearRecentFiles() {
  const prefs = loadEditorPrefs();
  prefs.recentFiles = [];
  saveEditorPrefs();
  if (typeof app.clearRecentDocuments === 'function') {
    try {
      app.clearRecentDocuments();
    } catch {
      // Ignore
    }
  }
  if (app.isReady()) {
    createApplicationMenu();
  }
  broadcastRecentFiles([]);
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] || 'application/octet-stream';
}

/**
 * Resolves a list of file paths into payloads (with companion buffers/textures for glTF).
 */
function resolveFilePayloads(filePaths) {
  const loadedPaths = new Set();
  const payloads = [];

  const addFilePayload = (filePath, relativeName) => {
    const normalized = path.resolve(filePath);
    if (loadedPaths.has(normalized)) return;
    if (!fs.existsSync(normalized) || !fs.statSync(normalized).isFile()) return;
    loadedPaths.add(normalized);

    const buffer = fs.readFileSync(normalized);
    payloads.push({
      name: relativeName || path.basename(normalized),
      path: normalized,
      data: new Uint8Array(buffer),
      mimeType: getMimeType(normalized),
    });
  };

  for (const filePath of filePaths) {
    addFilePayload(filePath);

    // If a .gltf file was selected, automatically include companion .bin and texture files from its directory
    if (path.extname(filePath).toLowerCase() === '.gltf') {
      try {
        const baseDir = path.dirname(filePath);
        const gltfJson = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        const uris = [];
        if (Array.isArray(gltfJson.buffers)) {
          gltfJson.buffers.forEach((b) => b.uri && uris.push(b.uri));
        }
        if (Array.isArray(gltfJson.images)) {
          gltfJson.images.forEach((img) => img.uri && uris.push(img.uri));
        }
        for (const uri of uris) {
          if (uri.startsWith('data:') || uri.startsWith('http://') || uri.startsWith('https://')) continue;
          const decodedUri = decodeURIComponent(uri);
          const companionPath = path.resolve(baseDir, decodedUri);
          if (companionPath.startsWith(baseDir)) {
            addFilePayload(companionPath, decodedUri.replace(/\\/g, '/'));
          }
        }
      } catch (err) {
        console.warn('[Electron] Could not auto-resolve companion files for .gltf:', err);
      }
    }

    // If a .dae file was selected, automatically include companion texture files referenced via <init_from>
    if (path.extname(filePath).toLowerCase() === '.dae') {
      try {
        const baseDir = path.dirname(filePath);
        const daeText = fs.readFileSync(filePath, 'utf8');
        const initFromRegex = /<init_from[^>]*>([\s\S]*?)<\/init_from>/gi;
        let match;
        while ((match = initFromRegex.exec(daeText)) !== null) {
          let rawUri = match[1];
          const refMatch = rawUri.match(/<ref[^>]*>([\s\S]*?)<\/ref>/i);
          if (refMatch) rawUri = refMatch[1];
          rawUri = rawUri.replace(/<[^>]+>/g, '').trim();
          if (!rawUri || rawUri.startsWith('data:') || rawUri.startsWith('http://') || rawUri.startsWith('https://')) continue;
          if (rawUri.startsWith('file:')) {
            try {
              rawUri = decodeURIComponent(rawUri.replace(/^file:(\/\/)?/i, ''));
            } catch {
              continue;
            }
          } else {
            try {
              rawUri = decodeURIComponent(rawUri);
            } catch {
              // Keep raw string
            }
          }
          const cleanRel = rawUri.replace(/\\/g, '/');
          const companionPath = path.isAbsolute(cleanRel) ? path.resolve(cleanRel) : path.resolve(baseDir, cleanRel);
          if (companionPath.startsWith(baseDir + path.sep) || companionPath === baseDir) {
            addFilePayload(companionPath, cleanRel.replace(/^(\.\/|\/)+/, ''));
          }
        }
      } catch (err) {
        console.warn('[Electron] Could not auto-resolve companion files for .dae:', err);
      }
    }
  }

  return payloads;
}

/**
 * Dispatches files to a specific target window.
 */
function dispatchFilesToWindow(win, filePaths) {
  if (!win || win.isDestroyed() || !filePaths || filePaths.length === 0) return;
  const payloads = resolveFilePayloads(filePaths);
  if (payloads.length > 0) {
    win.webContents.send('file:open-from-os', payloads);
    win._hasLoadedDocument = true;
    const primaryPayload =
      payloads.find((p) => p.path && MODEL_EXTENSIONS.has(path.extname(p.path).toLowerCase())) || payloads[0];
    if (primaryPayload?.path) {
      rememberDirectoryForFile(primaryPayload.path, 'model');
      addRecentFile(primaryPayload.path);
    }
  }
}

/**
 * Resolves the active or event target window dynamically.
 */
function getTargetWindow(event) {
  if (event && event.sender) {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) return win;
  }
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed()) return focused;
  if (openWindows.size > 0) {
    return Array.from(openWindows)[0];
  }
  return null;
}

// macOS "Open With" / Double-click in Finder / Drag & Drop to Dock handler
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (!app.isReady()) {
    pendingInitialFiles.push(filePath);
    return;
  }

  const focused = BrowserWindow.getFocusedWindow();
  if (focused && focused._isRendererReady && !focused._hasLoadedDocument) {
    dispatchFilesToWindow(focused, [filePath]);
  } else {
    createWindow([filePath]);
  }
});

// Process command-line file arguments (Windows / Linux / macOS CLI)
function getCommandLineFileArgs() {
  const args = process.argv.slice(1);
  return args.filter((arg) => {
    if (arg.startsWith('-') || arg.startsWith('http:') || arg.startsWith('https:')) return false;
    try {
      if (fs.existsSync(arg) && fs.statSync(arg).isFile()) {
        const ext = path.extname(arg).toLowerCase();
        return MODEL_EXTENSIONS.has(ext);
      }
    } catch {
      return false;
    }
    return false;
  });
}

async function handleMenuOpen() {
  const targetWin = BrowserWindow.getFocusedWindow();
  if (targetWin && !targetWin.isDestroyed()) {
    targetWin.webContents.send('menu:command', 'file:open');
  } else {
    const defaultPath = getDefaultDirectory('model');
    const result = await dialog.showOpenDialog(null, {
      title: 'Open 3D Model',
      ...(defaultPath ? { defaultPath } : {}),
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '3D Models & Assets',
          extensions: ['glb', 'gltf', 'obj', 'stl', 'ply', 'fbx', 'dae', 'babylon', 'splat', 'spz', 'sog'],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (!result.canceled && result.filePaths && result.filePaths.length > 0) {
      rememberDirectoryForFile(result.filePaths[0], 'model');
      createWindow(result.filePaths);
    }
  }
}

function handleMenuOpenRecent(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    removeRecentFile(filePath);
    return;
  }
  const targetWin = BrowserWindow.getFocusedWindow() || (openWindows.size > 0 ? Array.from(openWindows)[0] : null);
  if (targetWin && !targetWin.isDestroyed()) {
    dispatchFilesToWindow(targetWin, [filePath]);
  } else {
    createWindow([filePath]);
  }
}

function createApplicationMenu() {
  const isMac = process.platform === 'darwin';

  const sendMenuCommand = (cmd, payload) => {
    const targetWin = BrowserWindow.getFocusedWindow() || (openWindows.size > 0 ? Array.from(openWindows)[0] : null);
    if (targetWin && !targetWin.isDestroyed()) {
      targetWin.webContents.send('menu:command', cmd, payload);
    }
  };

  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'New Scene',
          accelerator: 'CmdOrCtrl+Alt+N',
          click: () => sendMenuCommand('file:new'),
        },
        {
          label: 'New Window',
          accelerator: 'CmdOrCtrl+N',
          click: () => createWindow(),
        },
        { type: 'separator' },
        {
          label: 'Open 3D Model...',
          accelerator: 'CmdOrCtrl+O',
          click: () => handleMenuOpen(),
        },
        {
          label: 'Import 3D Model...',
          accelerator: 'CmdOrCtrl+I',
          click: () => sendMenuCommand('file:import'),
        },
        {
          label: 'Open Recent',
          submenu: (() => {
            const recent = getRecentFiles();
            const items =
              recent.length > 0
                ? recent.map((entry) => ({
                    label: entry.name,
                    sublabel: path.dirname(entry.path),
                    click: () => handleMenuOpenRecent(entry.path),
                  }))
                : [{ label: 'No Recent Files', enabled: false }];
            return [
              ...items,
              { type: 'separator' },
              {
                label: 'Clear Recent',
                enabled: recent.length > 0,
                click: () => clearRecentFiles(),
              },
            ];
          })(),
        },
        { type: 'separator' },
        {
          label: 'Save Scene',
          accelerator: 'CmdOrCtrl+S',
          click: () => sendMenuCommand('file:save'),
        },
        {
          label: 'Save Scene As...',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => sendMenuCommand('file:save-as'),
        },
        {
          label: 'Export 3D Model...',
          accelerator: 'CmdOrCtrl+E',
          click: () => sendMenuCommand('file:export'),
        },
        { type: 'separator' },
        ...(isMac
          ? [
              {
                label: 'Quick Look Preview',
                accelerator: 'CmdOrCtrl+Y',
                click: () => sendMenuCommand('file:quicklook'),
              },
              { type: 'separator' },
            ]
          : []),
        {
          label: 'Close Window',
          accelerator: 'CmdOrCtrl+W',
          role: 'close',
        },
        ...(!isMac ? [{ type: 'separator' }, { role: 'quit' }] : []),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          click: () => sendMenuCommand('edit:undo'),
        },
        {
          label: 'Redo',
          accelerator: isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y',
          click: () => sendMenuCommand('edit:redo'),
        },
        { type: 'separator' },
        { role: 'cut' },
        {
          label: 'Copy',
          accelerator: 'CmdOrCtrl+C',
          click: () => sendMenuCommand('edit:copy'),
        },
        {
          label: 'Paste',
          accelerator: 'CmdOrCtrl+V',
          click: () => sendMenuCommand('edit:paste'),
        },
        {
          label: 'Select All',
          accelerator: 'CmdOrCtrl+A',
          click: () => sendMenuCommand('edit:select-all'),
        },
        { type: 'separator' },
        {
          label: 'Duplicate Mesh',
          accelerator: 'CmdOrCtrl+D',
          registerAccelerator: false,
          click: () => sendMenuCommand('edit:duplicate'),
        },
        {
          label: 'Group Selected',
          accelerator: 'CmdOrCtrl+G',
          registerAccelerator: false,
          click: () => sendMenuCommand('edit:group'),
        },
        {
          label: 'Ungroup Selected',
          accelerator: 'CmdOrCtrl+Shift+G',
          registerAccelerator: false,
          click: () => sendMenuCommand('edit:ungroup'),
        },
        { type: 'separator' },
        {
          label: 'Delete Selected',
          accelerator: 'Delete',
          registerAccelerator: false,
          click: () => sendMenuCommand('edit:delete'),
        },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Center Selection',
          accelerator: 'F',
          registerAccelerator: false,
          click: () => sendMenuCommand('view:focus'),
        },
        {
          label: 'Toggle Ground Grid',
          click: () => sendMenuCommand('view:toggle-grid'),
        },
        { type: 'separator' },
        {
          label: 'Floating Windows Layout',
          click: () => sendMenuCommand('view:layout-floating'),
        },
        {
          label: 'Docked Stackpanel Layout',
          click: () => sendMenuCommand('view:layout-stack'),
        },
        {
          label: 'Dock Layout',
          click: () => sendMenuCommand('view:layout-dock'),
        },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac
          ? [
              { type: 'separator' },
              { role: 'front' },
              { type: 'separator' },
              { role: 'window' },
            ]
          : [{ role: 'close' }]),
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Mesh Editor Guide & Documentation',
          click: () => sendMenuCommand('help:documentation'),
        },
        {
          label: 'GitHub Repository',
          click: async () => {
            await shell.openExternal('https://github.com/peer2p/mesheditor');
          },
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function createWindow(filePathsToOpen = null, options = {}) {
  const isMac = process.platform === 'darwin';
  const iconPath = path.join(__dirname, '..', 'build', isMac ? 'icon.icns' : 'icon.png');
  const splashController = options?.splashController || null;

  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    title: 'Mesh Editor',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0e14' : '#f6f8fa',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
    },
  });

  win._pendingFiles = Array.isArray(filePathsToOpen) && filePathsToOpen.length > 0 ? [...filePathsToOpen] : [];
  win._isRendererReady = false;
  win._isReadyToShow = false;
  win._hasLoadedDocument = false;
  openWindows.add(win);

  if (isMac && app.setAboutPanelOptions) {
    app.setAboutPanelOptions({
      applicationName: 'Mesh Editor',
      applicationVersion: getAppVersion(),
      copyright: 'Copyright © 2026 Daniel Peer',
      credits: 'Mesh Editor can create, edit and convert 3D meshes in common formats',
    });
  }

  if (splashController) {
    splashController.attachWindow(win);
    splashController.setProgress(24, 'Loading Mesh Editor...');

    win.webContents.once('dom-ready', () => {
      splashController.setProgress(52, 'Initializing 3D Engine...');
    });

    win.once('ready-to-show', () => {
      win._isReadyToShow = true;
      splashController.setProgress(82, 'Preparing 3D Workspace...');
      if (win._isRendererReady) {
        splashController.revealWindow(win);
      }
    });

    win.webContents.on('did-fail-load', (_event, errorCode, _errorDescription, _validatedURL, isMainFrame) => {
      if (isMainFrame && errorCode !== -3) {
        splashController.revealWindow(win, { immediate: true });
      }
    });

    win._onRendererReady = () => {
      splashController.setProgress(96, 'Finalizing 3D Scene...');
      if (win._isReadyToShow) {
        splashController.revealWindow(win);
      }
    };
  } else {
    win.once('ready-to-show', () => {
      win._isReadyToShow = true;
      win.show();
    });
  }

  // Native right-click context menu for editable form fields and text selections
  win.webContents.on('context-menu', (_event, params) => {
    const hasSelection = Boolean(params.selectionText && params.selectionText.trim().length > 0);
    if (!params.isEditable && !hasSelection) return;

    const menuItems = [];
    if (params.isEditable) {
      menuItems.push(
        { role: 'undo', enabled: params.editFlags.canUndo },
        { role: 'redo', enabled: params.editFlags.canRedo },
        { type: 'separator' },
        { role: 'cut', enabled: params.editFlags.canCut },
        { role: 'copy', enabled: params.editFlags.canCopy },
        { role: 'paste', enabled: params.editFlags.canPaste },
        { role: 'selectAll', enabled: params.editFlags.canSelectAll }
      );
    } else if (hasSelection) {
      menuItems.push({ role: 'copy', enabled: params.editFlags.canCopy });
    }

    if (menuItems.length > 0) {
      Menu.buildFromTemplate(menuItems).popup({ window: win });
    }
  });

  // Open external links (e.g. ChatGPT/Codex OAuth sign-in, docs, GitHub) in the user's system browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch((err) => {
        console.warn('[Electron] Could not open external URL:', url, err?.message || err);
      });
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  const devUrl = process.env.MESHEDITOR_DEV_URL || (process.argv.includes('--dev') ? 'http://localhost:8080' : null);
  if (devUrl) {
    win.loadURL(devUrl);
  } else {
    const indexPath = path.join(__dirname, '..', 'dist', 'index.html');
    win.loadFile(indexPath);
  }

  win.on('closed', () => {
    openWindows.delete(win);
    if (splashController) {
      splashController.closeImmediate();
    }
  });

  return win;
}

// IPC Handlers
ipcMain.on('edit:action', (event, action) => {
  const wc = event.sender;
  if (!wc || wc.isDestroyed()) return;
  switch (action) {
    case 'undo':
      wc.undo();
      break;
    case 'redo':
      wc.redo();
      break;
    case 'cut':
      wc.cut();
      break;
    case 'copy':
      wc.copy();
      break;
    case 'paste':
      wc.paste();
      break;
    case 'pasteAndMatchStyle':
      wc.pasteAndMatchStyle();
      break;
    case 'delete':
      wc.delete();
      break;
    case 'selectAll':
      wc.selectAll();
      break;
  }
});

ipcMain.on('app:ready', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) {
    win._isRendererReady = true;
    if (typeof win._onRendererReady === 'function') {
      const handler = win._onRendererReady;
      win._onRendererReady = null;
      handler();
    }
    if (win._pendingFiles && win._pendingFiles.length > 0) {
      const files = [...win._pendingFiles];
      win._pendingFiles.length = 0;
      dispatchFilesToWindow(win, files);
    }
  }
});

ipcMain.handle('dialog:openFiles', async (event, options = {}) => {
  const targetWin = getTargetWindow(event);
  if (!targetWin) return null;

  const kind = options.kind === 'texture' ? 'texture' : 'model';
  const extensions = options.extensions || [
    'glb',
    'gltf',
    'obj',
    'stl',
    'ply',
    'fbx',
    'dae',
    'babylon',
    'splat',
    'spz',
    'sog',
    'bin',
    'png',
    'jpg',
    'jpeg',
    'webp',
  ];

  const properties = ['openFile'];
  if (options.multiSelections !== false) {
    properties.push('multiSelections');
  }

  const defaultPath = getExistingDirectory(options.defaultPath) || getDefaultDirectory(kind);
  const result = await dialog.showOpenDialog(targetWin, {
    title: options.title || 'Open 3D Model',
    ...(defaultPath ? { defaultPath } : {}),
    properties,
    filters: [
      { name: kind === 'texture' ? 'Image Textures' : '3D Models & Assets', extensions },
      { name: 'All Files', extensions: ['*'] },
    ],
  });

  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }

  rememberDirectoryForFile(result.filePaths[0], kind);
  if (kind === 'model') {
    targetWin._hasLoadedDocument = true;
    const primaryModel = result.filePaths.find((fp) => MODEL_EXTENSIONS.has(path.extname(fp).toLowerCase()));
    if (primaryModel) {
      addRecentFile(primaryModel);
    }
  }
  return resolveFilePayloads(result.filePaths);
});

ipcMain.handle('recent:list', () => {
  return getRecentFiles();
});

ipcMain.handle('recent:open', async (event, filePath) => {
  const targetWin = getTargetWindow(event);
  if (!targetWin || !filePath || typeof filePath !== 'string') {
    return { ok: false, missing: true };
  }
  const normalized = path.resolve(filePath);
  if (!fs.existsSync(normalized) || !fs.statSync(normalized).isFile()) {
    removeRecentFile(normalized);
    return { ok: false, missing: true };
  }
  rememberDirectoryForFile(normalized, 'model');
  addRecentFile(normalized);
  targetWin._hasLoadedDocument = true;
  return { ok: true, payloads: resolveFilePayloads([normalized]) };
});

ipcMain.handle('recent:clear', () => {
  clearRecentFiles();
  return { ok: true };
});

ipcMain.handle('file:writeDirect', async (event, options = {}) => {
  const targetWin = getTargetWindow(event);
  if (!targetWin || !options || !options.filePath || !options.data) {
    return { saved: false, error: 'Missing file path or data' };
  }

  const resolvedPath = path.resolve(String(options.filePath));
  const ext = path.extname(resolvedPath).toLowerCase();
  if (ext !== '.babylon') {
    return { saved: false, error: 'Direct overwrite is only supported for .babylon scene files' };
  }

  try {
    const parentDir = path.dirname(resolvedPath);
    if (!fs.existsSync(parentDir) || !fs.statSync(parentDir).isDirectory()) {
      return { saved: false, missingDirectory: true, error: 'Target folder no longer exists' };
    }
    fs.writeFileSync(resolvedPath, Buffer.from(options.data));
    rememberDirectoryForFile(resolvedPath, 'model');
    addRecentFile(resolvedPath);
    return { saved: true, filePath: resolvedPath };
  } catch (err) {
    return { saved: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('dialog:saveFile', async (event, options = {}) => {
  const targetWin = getTargetWindow(event);
  if (!targetWin || !options.data) return { saved: false };

  const format = (options.format || 'glb').toLowerCase();
  const rawDefaultPath = options.defaultPath || `model_edited.${format}`;
  const lastDir = getDefaultDirectory('model');
  let defaultPath;
  if (path.isAbsolute(rawDefaultPath)) {
    const parentDir = getExistingDirectory(path.dirname(rawDefaultPath));
    defaultPath = parentDir
      ? rawDefaultPath
      : lastDir
        ? path.join(lastDir, path.basename(rawDefaultPath))
        : path.basename(rawDefaultPath);
  } else {
    defaultPath = lastDir ? path.join(lastDir, path.basename(rawDefaultPath)) : rawDefaultPath;
  }

  const filterMap = {
    glb: { name: 'Binary glTF (.glb)', extensions: ['glb'] },
    gltf: { name: 'glTF 2.0 (.gltf)', extensions: ['gltf'] },
    babylon: { name: 'Babylon.js Scene (.babylon)', extensions: ['babylon'] },
    obj: { name: 'Wavefront OBJ (.obj)', extensions: ['obj'] },
    stl: { name: 'Stereolithography STL (.stl)', extensions: ['stl'] },
    ply: { name: 'PLY Point Cloud / Mesh (.ply)', extensions: ['ply'] },
    splat: { name: 'Gaussian Splat (.splat)', extensions: ['splat'] },
  };

  const primaryFilter = filterMap[format] || { name: '3D Model', extensions: [format] };

  const result = await dialog.showSaveDialog(targetWin, {
    title: options.title || 'Save 3D Model',
    defaultPath,
    filters: [primaryFilter, { name: 'All Files', extensions: ['*'] }],
  });

  if (result.canceled || !result.filePath) {
    return { saved: false };
  }

  fs.writeFileSync(result.filePath, Buffer.from(options.data));
  rememberDirectoryForFile(result.filePath, 'model');
  if (options.addToRecent !== false) {
    addRecentFile(result.filePath);
  }

  return { saved: true, filePath: result.filePath };
});

ipcMain.on('window:setTitle', (event, title) => {
  const targetWin = getTargetWindow(event);
  if (targetWin && !targetWin.isDestroyed() && typeof title === 'string') {
    targetWin.setTitle(title);
  }
});

ipcMain.on('window:setRepresentedFilename', (event, filePath) => {
  const targetWin = getTargetWindow(event);
  if (process.platform === 'darwin' && targetWin && !targetWin.isDestroyed()) {
    targetWin.setRepresentedFilename(filePath || '');
    if (filePath) {
      targetWin._hasLoadedDocument = true;
      if (fs.existsSync(filePath)) {
        app.addRecentDocument(filePath);
      }
    }
  }
});

ipcMain.on('window:setDocumentEdited', (event, isEdited) => {
  const targetWin = getTargetWindow(event);
  if (process.platform === 'darwin' && targetWin && !targetWin.isDestroyed()) {
    targetWin.setDocumentEdited(Boolean(isEdited));
  }
});

// macOS Quick Look Preview Handlers
ipcMain.handle('preview:file', async (event, { filePath, displayName }) => {
  const targetWin = getTargetWindow(event);
  if (process.platform === 'darwin' && targetWin && !targetWin.isDestroyed()) {
    if (filePath && fs.existsSync(filePath)) {
      const ext = path.extname(filePath).toLowerCase();
      const nativeMacQuickLookExts = new Set([
        '.usdz',
        '.reality',
        '.png',
        '.jpg',
        '.jpeg',
        '.webp',
        '.gif',
        '.bmp',
        '.tiff',
        '.pdf',
      ]);
      if (!nativeMacQuickLookExts.has(ext)) {
        return {
          success: false,
          error: 'Format not natively readable by macOS Quick Look',
          fallbackToSnapshot: true,
        };
      }
      targetWin.previewFile(filePath, displayName || path.basename(filePath));
      return { success: true };
    }
    return { success: false, error: 'File does not exist on disk' };
  }
  return { success: false, error: 'Quick Look is only supported on macOS' };
});

ipcMain.handle('preview:snapshot', async (event, { base64Data, filename, displayName }) => {
  const targetWin = getTargetWindow(event);
  if (process.platform === 'darwin' && targetWin && !targetWin.isDestroyed()) {
    try {
      const cleanBase64 = (base64Data || '').replace(/^data:image\/\w+;base64,/, '');
      const buffer = Buffer.from(cleanBase64, 'base64');
      const tempDir = app.getPath('temp');
      const rawName = filename || `MeshEditor_Preview_${Date.now()}`;
      const previewFileName = rawName.toLowerCase().endsWith('.png') ? rawName : `${rawName}.png`;
      const tempFilePath = path.join(tempDir, previewFileName);
      fs.writeFileSync(tempFilePath, buffer);

      let cleanDisplayName = displayName || previewFileName;
      if (!cleanDisplayName.toLowerCase().endsWith('.png')) {
        cleanDisplayName = `${cleanDisplayName}.png`;
      }

      targetWin.previewFile(tempFilePath, cleanDisplayName);
      return { success: true, filePath: tempFilePath };
    } catch (err) {
      console.warn('[Electron] Could not show Quick Look preview snapshot:', err);
      return { success: false, error: err.message };
    }
  }
  return { success: false, error: 'Quick Look is only supported on macOS' };
});

let localBridgeServer = null;

function startEmbeddedLocalAIBridge() {
  if (localBridgeServer) return;
  try {
    const { startStandaloneBridgeServer, ensureExtendedCliPath } = require('../scripts/local-ai-bridge');
    if (typeof ensureExtendedCliPath === 'function') {
      const extended = ensureExtendedCliPath(process.env);
      if (extended && extended.PATH) {
        process.env.PATH = extended.PATH;
      }
    }
    localBridgeServer = startStandaloneBridgeServer(
      Number(process.env.LOCAL_AI_BRIDGE_PORT || process.env.AGY_BRIDGE_PORT) || 8787
    );
  } catch (err) {
    console.warn('[Electron] Could not start embedded Local AI Bridge:', err?.message || err);
  }
}

app.whenReady().then(() => {
  const splashController = createSplashController();

  startEmbeddedLocalAIBridge();
  createApplicationMenu();

  const cliFiles = getCommandLineFileArgs();
  const initialFiles = pendingInitialFiles.length > 0 ? pendingInitialFiles : cliFiles;

  createWindow(initialFiles.length > 0 ? initialFiles : null, { splashController });

  app.on('activate', () => {
    if (openWindows.size === 0) {
      createWindow();
    }
  });
});

app.on('will-quit', () => {
  if (activeSplashController) {
    activeSplashController.closeImmediate();
  }
  if (localBridgeServer && typeof localBridgeServer.close === 'function') {
    try {
      localBridgeServer.close();
    } catch {
      // ignore close errors
    }
    localBridgeServer = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
