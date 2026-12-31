'use strict';

// Electron entry point for the Windows and Linux desktop app. The reader itself
// is the same self-contained HTML page used by the browser and Android builds.

const { app, BrowserWindow, Menu, dialog, protocol, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const APP_ID = 'local.epub.reader';
const APP_ORIGIN = 'app://epub-reader';
const APP_URL = `${APP_ORIGIN}/index.html`;
const ALLOWED_SCHEMES = new Set(['app:', 'data:', 'blob:', 'devtools:', 'chrome:', 'chrome-devtools:']);

let mainWindow = null;
let readerBytes = null;

if (process.env.EPUB_READER_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.EPUB_READER_USER_DATA));
}

// Match the installed .desktop file name so Linux desktops associate the
// running window with the app icon and launcher entry.
if (process.platform === 'linux') app.setDesktopName(APP_ID);

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

function readerFile() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'epub-reader.html')
    : path.join(__dirname, '..', 'release', 'epub-reader.html');
}

function iconFile() {
  const relative = process.platform === 'win32' ? 'icon.ico' : path.join('icons', '256x256.png');
  return app.isPackaged
    ? path.join(process.resourcesPath, relative)
    : path.join(__dirname, 'assets', relative);
}

function isAppUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'app:' && url.host === 'epub-reader' && url.pathname === '/index.html';
  } catch {
    return false;
  }
}

function isAppOrigin(value) {
  try {
    return new URL(value).origin === APP_ORIGIN;
  } catch {
    return false;
  }
}

function configureSession() {
  const ses = session.defaultSession;

  // The desktop app is completely offline: only the bundled page and local
  // in-memory resources may load. Any accidental request is dropped here as well.
  ses.webRequest.onBeforeRequest((details, callback) => {
    let scheme = '';
    try {
      scheme = new URL(details.url).protocol;
    } catch {}
    callback({ cancel: !ALLOWED_SCHEMES.has(scheme) });
  });

  // The reader only ever needs read-only access to a folder of EPUBs chosen by
  // the reader. Everything else (camera, microphone, notifications, ...) is denied.
  const readOnlyFileSystem = (permission, details) =>
    permission === 'fileSystem' && details && details.fileAccessType !== 'writable';

  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) =>
    isAppOrigin(requestingOrigin) && readOnlyFileSystem(permission, details));

  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestingUrl = details && details.requestingUrl;
    callback(Boolean(requestingUrl && isAppOrigin(requestingUrl) && readOnlyFileSystem(permission, details)));
  });

  ses.on('will-download', (event) => event.preventDefault());
}

function registerAppProtocol() {
  protocol.handle('app', async (request) => {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return new Response('Bad request', { status: 400 });
    }
    if (url.protocol !== 'app:' || url.host !== 'epub-reader' || url.pathname !== '/index.html') {
      return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    try {
      if (!readerBytes) readerBytes = await fs.promises.readFile(readerFile());
      return new Response(readerBytes, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    } catch (error) {
      console.error(error);
      return new Response('The reader could not be loaded.', { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  });
}

function handleShortcut(event, input) {
  if (input.type !== 'keyDown') return;
  const key = String(input.key || '').toLowerCase();
  if (key === 'f11' && !input.control && !input.alt && !input.meta) {
    event.preventDefault();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setFullScreen(!mainWindow.isFullScreen());
    return;
  }
  if (!app.isPackaged) return;
  const devTools = key === 'f12' || (input.control && input.shift && ['i', 'j', 'c'].includes(key));
  const reload = key === 'f5' || (input.control && key === 'r');
  if (devTools || reload) event.preventDefault();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 360,
    minHeight: 520,
    useContentSize: true,
    backgroundColor: '#000000',
    show: false,
    title: 'epub-reader',
    icon: iconFile(),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged || process.env.EPUB_READER_DEVTOOLS === '1',
    },
  });

  mainWindow.removeMenu();
  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.show();
    mainWindow.focus();
  });

  const contents = mainWindow.webContents;
  contents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  contents.on('will-redirect', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  contents.on('before-input-event', handleShortcut);
  contents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    dialog.showErrorBox('epub-reader', `Could not open the reader: ${errorDescription}`);
    app.quit();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(APP_URL).catch((error) => {
    dialog.showErrorBox('epub-reader', `Could not open the reader: ${error.message}`);
    app.quit();
  });
}

async function start() {
  app.setAppUserModelId(APP_ID);
  Menu.setApplicationMenu(null);

  const reader = readerFile();
  if (!fs.existsSync(reader)) {
    dialog.showErrorBox('epub-reader', 'The reader has not been built yet.\nRun "npm run build" first.');
    app.quit();
    return;
  }

  configureSession();
  registerAppProtocol();
  createWindow();
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.on('web-contents-created', (event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });

  app.whenReady().then(start).catch((error) => {
    dialog.showErrorBox('epub-reader', error.message || String(error));
    app.quit();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}
