/** Athena Desktop: the Athena site in its own window, plus access to folders the user chooses on this PC. */
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerMonitor, shell, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { autoUpdater } from 'electron-updater';
import { watch, type FSWatcher } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { FolderRegistry, guardPath, type LocalFolder } from './folders';
import { readFileBytes, readText, writeText } from './fileAccess';
import { appLinkPath, chatLinkPath, classifyUrl, isAthenaFrame, launchMode, type LaunchMode } from './navigation';
import { isIndexable, Scanner } from './scanner';
import { installElgato } from './elgato';
import { createClipboardSourceReader } from './clipboardSource';
import { createMicrophoneMonitor } from './microphone';
import { RecordingManager } from './recording';

const ATHENA_URL = process.env.ATHENA_URL ?? 'https://athena.themicrosoftcloudblog.com';
const ATHENA_ORIGIN = new URL(ATHENA_URL).origin;
// A copy pointed at a local or test site keeps its own settings, so it can run beside the installed app.
if (process.env.ATHENA_URL !== undefined && ATHENA_ORIGIN !== 'https://athena.themicrosoftcloudblog.com') {
  app.setPath('userData', `${app.getPath('userData')} (${new URL(ATHENA_URL).host.replace(/[^a-zA-Z0-9.-]/g, '-')})`);
}

let mainWindow: BrowserWindow | null = null;
let readyToOpen = false;
const pendingLaunches = new Set<LaunchMode>([launchMode(process.argv)]);
let registry: FolderRegistry;
const scanner = new Scanner();
const watchers = new Map<string, FSWatcher>();
const desktopNoticeClaims = new Set<string>();
let changeTimer: NodeJS.Timeout | null = null;
let recording: RecordingManager | null = null;
let quitAfterRecording = false;

process.on('unhandledRejection', (reason: unknown) => { console.error('Unhandled promise rejection in Athena Desktop:', reason); });

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    const mode = launchMode(commandLine);
    if (readyToOpen) openExperience(mode);
    else pendingLaunches.add(mode);
  });
  app.whenReady().then(start).catch((err: unknown) => {
    dialog.showErrorBox('Athena could not start', err instanceof Error ? err.message : String(err));
    app.quit();
  });
  app.on('window-all-closed', () => { app.quit(); });
}

async function start(): Promise<void> {
  registry = new FolderRegistry(join(app.getPath('userData'), 'local-folders.json'));
  await registry.load();
  recording = new RecordingManager(
    join(app.getPath('userData'), 'recording.json'),
    join(app.getAppPath(), 'assets', 'recorder.html'),
    join(__dirname, 'recorderPreload.js'),
    state => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (isAthenaFrame(win.webContents.getURL(), ATHENA_ORIGIN)) win.webContents.send('recording:state', state);
      }
    },
  );
  await recording.load();
  registerIpc();
  app.on('before-quit', (event) => {
    if (quitAfterRecording || !recording?.isActive()) return;
    event.preventDefault();
    void confirmStopRecording(BrowserWindow.getFocusedWindow() ?? mainWindow).then(stopped => {
      if (!stopped) return;
      quitAfterRecording = true;
      app.quit();
    });
  });
  const openPresentation = installElgato(ATHENA_ORIGIN, path => createWindow(new URL(path, ATHENA_ORIGIN).href), openExperience,
    () => !quitAfterRecording && recording?.isActive() === true);
  watchFolders(await registry.folders());
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'Athena',
      submenu: [
        { id: 'open-workspace', label: 'Open Athena', accelerator: 'CmdOrCtrl+Shift+H', click: () => { openExperience('workspace'); } },
        { label: 'Presentation and Stream Deck', click: openPresentation },
        { type: 'separator' },
        { role: 'close' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
  ]));
  readyToOpen = true;
  for (const mode of pendingLaunches) openExperience(mode);
  pendingLaunches.clear();
  if (app.isPackaged) {
    let offeredVersion: string | null = null;
    autoUpdater.on('update-downloaded', (info) => {
      if (offeredVersion === info.version) return;
      offeredVersion = info.version;
      const options: Electron.MessageBoxOptions = {
        type: 'info',
        title: 'Athena update ready',
        message: `Athena ${info.version} is ready to install.`,
        detail: 'Restart now to finish updating. Choose Later to install it the next time Athena closes.',
        buttons: ['Restart now', 'Later'],
        defaultId: 0,
        cancelId: 1,
      };
      const owner = BrowserWindow.getFocusedWindow() ?? mainWindow;
      void (owner && !owner.isDestroyed() ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options)).then(({ response }) => {
        if (response === 0) setImmediate(() => { autoUpdater.quitAndInstall(true, true); });
      });
    });
    const checkForUpdates = (): void => {
      autoUpdater.checkForUpdates().catch((err: unknown) => {
        console.error('Update check failed:', err);
      });
    };
    checkForUpdates();
    // Athena stays open for days, so a release published after launch must still be offered.
    setInterval(checkForUpdates, 4 * 60 * 60 * 1000);
  }
}

/** Windows ignores a plain focus() from another window, so the window is shown and raised explicitly. */
function bringToFront(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  win.setAlwaysOnTop(true);
  win.moveTop();
  win.focus();
  win.setAlwaysOnTop(false);
}

/** Opens or focuses the Athena window. Chat opens as the floating chat inside it, keeping the current page. */
function openExperience(mode: LaunchMode, path?: string): BrowserWindow {
  const chatPath = mode === 'chat' ? path ?? '/chat' : undefined;
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    bringToFront(mainWindow);
    // Navigates inside the open window (no reload), so its state and unsent drafts are kept.
    if (chatPath !== undefined) mainWindow.webContents.send('athena:open-chat', chatPath);
    else if (path !== undefined) mainWindow.webContents.send('athena:open-path', path);
    return mainWindow;
  }
  const target = chatPath ?? path;
  const win = createWindow(target === undefined ? ATHENA_URL : new URL(target, ATHENA_ORIGIN).href);
  mainWindow = win;
  win.on('close', (event) => {
    if (!recording?.isActive()) return;
    event.preventDefault();
    void confirmStopRecording(win).then(stopped => { if (stopped && !win.isDestroyed()) win.close(); });
  });
  win.on('closed', () => { mainWindow = null; });
  return win;
}

/** Asks before a recording is stopped by closing Athena; true once it has stopped and its files are saved. */
async function confirmStopRecording(owner: BrowserWindow | null): Promise<boolean> {
  const options: Electron.MessageBoxOptions = {
    type: 'warning', title: 'Recording in progress', message: 'Athena is recording.',
    detail: 'Stop the recording and save its files before closing? Choose Keep recording to carry on.',
    buttons: ['Stop and close', 'Keep recording'], defaultId: 1, cancelId: 1,
  };
  const { response } = owner && !owner.isDestroyed() ? await dialog.showMessageBox(owner, options) : await dialog.showMessageBox(options);
  if (response !== 0) return false;
  await recording?.stop().catch(() => undefined);
  return true;
}

function athenaPreferences(): Electron.WebPreferences {
  return {
    preload: join(__dirname, 'preload.js'),
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    autoplayPolicy: 'no-user-gesture-required',
    additionalArguments: [`--athena-origin=${ATHENA_ORIGIN}`, `--athena-version=${app.getVersion()}`],
  };
}

function createWindow(url: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 380,
    minHeight: 500,
    title: 'Athena',
    icon: join(__dirname, '..', 'assets', 'icon.png'),
    autoHideMenuBar: false,
    webPreferences: athenaPreferences(),
  });
  guardContents(win.webContents);
  void win.loadURL(url);
  return win;
}

function guardContents(contents: WebContents): void {
  contents.setWindowOpenHandler(({ url }) => {
    const chatPath = chatLinkPath(url, ATHENA_ORIGIN);
    if (chatPath !== null) {
      openExperience('chat', chatPath);
      return { action: 'deny' };
    }
    const appPath = appLinkPath(url, ATHENA_ORIGIN);
    if (appPath !== null) {
      openExperience('workspace', appPath);
      return { action: 'deny' };
    }
    switch (classifyUrl(url, ATHENA_ORIGIN)) {
      case 'athena':
        return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: athenaPreferences() } };
      case 'blank':
      case 'sign-in':
        return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } } };
      case 'external':
        void shell.openExternal(url);
        return { action: 'deny' };
      case 'deny':
        return { action: 'deny' };
    }
  });
  contents.on('did-create-window', (child) => { guardContents(child.webContents); });
  contents.on('will-navigate', (event, url) => {
    const kind = classifyUrl(url, ATHENA_ORIGIN);
    if (kind === 'athena' || kind === 'sign-in') return;
    event.preventDefault();
    if (kind === 'external') void shell.openExternal(url);
  });
  contents.on('will-attach-webview', (event) => { event.preventDefault(); });
  contents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) && input.shift && !input.alt && input.key.toLowerCase() === 'c') {
      event.preventDefault();
      openExperience('chat');
    }
  });
}

function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R>): void {
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (!isAthenaFrame(event.senderFrame?.url, ATHENA_ORIGIN)) throw new Error('Only the Athena site can use desktop features.');
    return fn(...(args as A));
  });
}

function registerIpc(): void {
  const readClipboardSource = createClipboardSourceReader();
  const microphoneUsers = createMicrophoneMonitor(process.execPath);
  handle('desktop:idle-seconds', async () => powerMonitor.getSystemIdleTime());
  handle('desktop:microphone-in-use', async () => microphoneUsers().length > 0);
  handle('recording:state', async () => recording!.state());
  handle('recording:sources', async () => recording!.sources());
  handle('recording:choose-folder', async () => recording!.chooseFolder(BrowserWindow.getFocusedWindow() ?? mainWindow));
  handle('recording:start', async (value: unknown) => recording!.start(value));
  handle('recording:stop', async () => recording!.stop());
  handle('recording:show-folder', async (path: unknown) => recording!.showFolder(path));
  handle('recording:preview', async (value: unknown) => recording!.preview(value));
  handle('desktop:claim-notice', async (key: string) => {
    if (typeof key !== 'string' || key.trim() === '' || key.length > 256) throw new Error('A valid notification key is required.');
    if (desktopNoticeClaims.has(key)) return false;
    desktopNoticeClaims.add(key);
    return true;
  });
  handle('desktop:notify', async (value: { title: string; body: string; path: string }) => {
    if (!value || typeof value.title !== 'string' || typeof value.body !== 'string' || typeof value.path !== 'string') {
      throw new Error('A notification title, body and Athena path are required.');
    }
    const target = new URL(value.path, ATHENA_ORIGIN).href;
    const chatPath = chatLinkPath(target, ATHENA_ORIGIN);
    const appPath = chatPath === null ? appLinkPath(target, ATHENA_ORIGIN) : null;
    if (chatPath === null && appPath === null) throw new Error('Notifications can only open Athena chat or an Athena page.');
    if (!Notification.isSupported()) return false;
    const notification = new Notification({
      title: value.title.slice(0, 100),
      body: value.body.slice(0, 240),
      silent: true,
    });
    notification.on('click', () => {
      if (chatPath !== null) openExperience('chat', chatPath);
      else if (appPath !== null) openExperience('workspace', appPath);
    });
    notification.show();
    return true;
  });
  handle('athena:clipboard-source', async (text: string) => {
    if (typeof text !== 'string') throw new Error('Clipboard text must be a string.');
    return readClipboardSource(text);
  });
  handle('athena:device', async () => ({ deviceId: (await registry.load()).deviceId, deviceName: hostname() }));
  handle('athena:list-folders', () => registry.folders());
  handle('athena:add-daily-insights', async () => {
    const owner = BrowserWindow.getFocusedWindow() ?? mainWindow;
    const options: Electron.OpenDialogOptions = {
      title: 'Choose the M365 Daily Insights folder (creates tasks, diary and knowledge)',
      defaultPath: app.getPath('home'),
      properties: ['openDirectory'],
    };
    const picked = owner === null ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(owner, options);
    const chosen = picked.filePaths[0];
    if (picked.canceled || chosen === undefined) return null;
    const folder = await registry.add(chosen, 'daily-insights');
    watchFolders(await registry.folders());
    return folder;
  });
  handle('athena:add-folder', async () => {
    const owner = BrowserWindow.getFocusedWindow() ?? mainWindow;
    const options: Electron.OpenDialogOptions = { title: 'Choose a folder for Athena', properties: ['openDirectory'] };
    const picked = owner === null ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(owner, options);
    const chosen = picked.filePaths[0];
    if (picked.canceled || chosen === undefined) return null;
    const folder = await registry.add(chosen);
    watchFolders(await registry.folders());
    return folder;
  });
  handle('athena:remove-folder', async (id: string) => {
    const removed = await registry.remove(String(id));
    watchFolders(await registry.folders());
    return removed;
  });
  handle('athena:scan', async () => scanner.scan((await registry.load()).deviceId, await registry.folders()));
  handle('athena:read-file', async (path: string) => readFileBytes(String(path), await registry.folders()));
  handle('athena:read-text', async (path: string) => readText(String(path), await registry.folders()));
  handle('athena:write-text', async (path: string, content: string) => {
    await writeText(String(path), content, await registry.folders());
  });
  handle('athena:show-in-folder', async (path: string) => {
    shell.showItemInFolder(await guardPath(String(path), await registry.folders()));
  });
  handle('athena:pick-file', async () => {
    const folders = await registry.folders();
    const first = folders[0];
    if (first === undefined) throw new Error('Add a folder in Local folders first.');
    const owner = BrowserWindow.getFocusedWindow() ?? mainWindow;
    const options: Electron.OpenDialogOptions = { title: 'Choose a file for Athena', defaultPath: first.path, properties: ['openFile'] };
    const picked = owner === null ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(owner, options);
    const chosen = picked.filePaths[0];
    if (picked.canceled || chosen === undefined) return null;
    return guardPath(chosen, folders);
  });
}

function watchFolders(folders: LocalFolder[]): void {
  const wanted = new Set(folders.map((f) => f.id));
  for (const [id, watcher] of watchers) {
    if (!wanted.has(id)) {
      watcher.close();
      watchers.delete(id);
    }
  }
  for (const folder of folders) {
    if (watchers.has(folder.id)) continue;
    try {
      const watcher = watch(folder.path, { recursive: true }, (_event, name) => {
        if (name === null || isIndexable(name.toString())) scheduleFilesChanged();
      });
      watcher.on('error', (err) => {
        console.error(`Stopped watching ${folder.path}:`, err);
        watchers.delete(folder.id);
      });
      watchers.set(folder.id, watcher);
    } catch (err) {
      console.error(`Could not watch ${folder.path}:`, err);
    }
  }
}

function scheduleFilesChanged(): void {
  if (changeTimer !== null) clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    changeTimer = null;
    for (const win of BrowserWindow.getAllWindows()) {
      if (isAthenaFrame(win.webContents.getURL(), ATHENA_ORIGIN)) win.webContents.send('athena:files-changed');
    }
  }, 3000);
}
