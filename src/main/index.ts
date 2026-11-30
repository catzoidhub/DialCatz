import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, screen, session, shell } from 'electron';
import { offerAppImageInstall } from './appimage';
import { checkGitUpdate, installGit, updateGit } from './gitinstall';
import { isLinux, isWin } from './platform';
import { messageBox, openDialog, saveDialog } from './dialogs';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative as relativePath, resolve as resolvePath, sep as pathSep } from 'node:path';
import { API_METHODS, uid, type ConnectRequest, type DevCatzSite, type DoCatzProject, type McatzpRun, type McatzpTab, type McatzpTabResponse, type Workspace, type EnvVariable, type PostmanChoice, type DialCatzApi, type HistoryEntry, type SpecLink, type SpecReview, type TreeItem, type WireRequest } from '@shared/types';
import { dataDir, store } from './store';
import { applySettings, setAiKey, setSettings, settings, startSupportClock } from './settings';
import * as http from './http';
import * as sockets from './ws';
import * as ws from './workspaces';
import * as srv from './servers';
import * as live from './live';
import { copyPlan, exportCollection, importAll, importSpec } from './importers';
import * as devcatz from './devcatz';
import * as docatz from './docatz';
import * as dbcatz from './dbcatz';
import * as git from './foldergit';
import * as gitHosts from './githosts';
import { GitRepos, workspaceIn } from './gitrepos';
import { onSharedChange } from './shared';
import * as postman from './postman';
import * as postmanApi from './postman-api';
import { toPostman } from './postman-export';
import * as datafile from './datafile';
import * as ai from './ai-features';
import { siteBase } from './shared';
import * as updates from './updates';
import * as reviews from './reviews';
import * as heardfrom from './heardfrom';
import * as uninstall from './uninstall';
import * as reports from './reports';
import { mergeRoutes } from './routemerge';
import { specApply, specDiff, withBase, type Fresh, type SpecPick } from './specsync';
import { fetchSpecText, freshFor, hashText, readSpecFile } from './specsource';
import * as mock from './mock';
import * as ci from './ci';
import * as bruno from './bruno';
import * as brunosync from './brunosync';
import { ciLiterals } from '@shared/ci';
import * as grpcClient from './grpc';
import { toOpenApi } from './openapi-export';
import { stringify as toYaml } from 'yaml';
import { scanFolder } from './specscan';
import * as dclink from './devcatzlink';
import * as dklink from './docatzlink';
import { browsersState, openWeb, refreshBrowsers } from './browsers';
import { Mcatzp } from './mcatzp';
import * as mcatzpSetup from './mcatzp/install';
import { MCATZP_TARGETS } from '@catzoid/mcatzp-host';
import { randomUUID } from 'node:crypto';
import { systemVersion } from './system';
import * as oauth from './oauth';
import * as clientCerts from './clientcerts';
import type { OAuthSettings } from '@shared/types';

/** OAuth settings as the window sent them: texts only, nothing else gets through. */
function oauthSettings(raw: unknown): OAuthSettings {
  const o = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : '');
  const grant = o.grant === 'client_credentials' || o.grant === 'password' || o.grant === 'device_code' ? o.grant : 'authorization_code';
  return { grant, tokenUrl: s(o.tokenUrl), clientId: s(o.clientId), clientSecret: s(o.clientSecret), scope: s(o.scope), audience: s(o.audience), clientAuth: o.clientAuth === 'body' ? 'body' : 'basic', authUrl: s(o.authUrl), deviceUrl: s(o.deviceUrl), redirectUri: s(o.redirectUri), pkce: o.pkce !== false, username: s(o.username), password: s(o.password) };
}

/**
 * DialCatz — an API client: collections, environments and history on this computer, team workspaces synced
 * through a self-hosted DialCatz Den. Links it answers:
 *   dialcatz://open                                  bring the window up
 *   dialcatz://open?site=<DevCatz site id>           the DevCatz import for that site (asks before importing)
 *   dialcatz://open?docatz=<compose project>[&service=<service>]  the DoCatz import for that project, that service
 *                                                    as baseUrl (asks before importing)
 *   dialcatz://open?workspace=<id>&collection=<id>[&mock=1]  that collection (and its Mock server panel), from DevCatz
 *   dialcatz://mock?site=<DevCatz site id>&spec=<path in the site>  its mock server (asks before importing the spec)
 *   dialcatz://mock?docatz=<project>[&service=<service>]  its mock server (asks before importing its routes)
 *   dialcatz://ws?url=<ws url>&mode=raw|socketio|pusher[&channel=…][&secret={{VAR}}][&name=…]  a WebSocket tab
 *   dialcatz://connect?server=<url>&code=<code>       join a team server with a one-time invite code; the window
 *                                                    shows the server address and asks before anything is sent
 */

// Chromium's HTTP cache has no useful limit of its own: `bun run dev` shares this data folder, and every Vite reload
// (main.css?t=…) left a copy behind, 1.2 GB by 2026-11. Requests go through Node, so the cache only serves the window.
app.commandLine.appendSwitch('disk-cache-size', String(64 * 1024 * 1024));

let win: BrowserWindow | null = null;
/** Run in CI: the repository picked last, for replacing files there after asking. */
let ciPicked: { collection: string; root: string } | null = null;
let pendingConnect: ConnectRequest | null = null;
const HISTORY = 'history';
const HISTORY_MAX = 300;

/**
 * Windows: the minimize / maximize / close buttons on a neutral block in the theme's colours (on the page's own
 * background they vanish in dark mode), 40 px tall — the page headers start below it. Repainted when the theme
 * changes. As DevCatz and DBCatz (Catzoid #76).
 */
function titleBarOverlay(): { color: string; symbolColor: string; height: number } {
  // Linux (GNOME, #87): the buttons bring their own round grey backgrounds, so no strip behind them (as DevCatz, DoCatz).
  if (isLinux) return { color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#e5e7eb' : '#1f2937', height: 40 };
  return nativeTheme.shouldUseDarkColors ? { color: '#2b2d34', symbolColor: '#e5e7eb', height: 40 } : { color: '#e7e8ec', symbolColor: '#1f2937', height: 40 };
}
if (isWin || isLinux) nativeTheme.on('updated', () => win && !win.isDestroyed() && win.setTitleBarOverlay(titleBarOverlay()));

/**
 * The window's size and place (Catzoid #95, as DevCatz 4348466): closing the window ends its renderer (it always did in
 * DialCatz; the app stays in the Dock on macOS), so the next window comes back where the last one was. x / y only when
 * they still fit a display (a monitor unplugged meanwhile), else the size alone; maximized again when it was.
 */
type Bounds = { x: number; y: number; width: number; height: number; maximized?: boolean };
const MIN = { width: 920, height: 560 };
function savedBounds(): Partial<Bounds> {
  const b = store.extra<Bounds>('windowBounds');
  if (!b || !(b.width >= MIN.width) || !(b.height >= MIN.height)) return {};
  const fits = screen.getAllDisplays().some(({ workArea: a }) => b.x >= a.x - 50 && b.y >= a.y - 50 && b.x + b.width <= a.x + a.width + 50 && b.y + b.height <= a.y + a.height + 50);
  return fits ? b : { width: b.width, height: b.height, maximized: b.maximized };
}
function saveBounds(w: BrowserWindow): void {
  if (w.isDestroyed() || w.isMinimized() || w.isFullScreen()) return;
  const maximized = w.isMaximized();
  store.setExtra('windowBounds', { ...(maximized ? w.getNormalBounds() : w.getBounds()), maximized });
}
/** What closing the window would stop (a collection run in the window), from the window itself; null = nothing. */
let closeGuard: string | null = null;
let quitting = false;

function createWindow(): void {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }
  const mac = process.platform === 'darwin';
  const at = savedBounds();
  win = new BrowserWindow({
    width: at.width ?? 1320,
    height: at.height ?? 840,
    ...(at.x !== undefined && at.y !== undefined ? { x: at.x, y: at.y } : {}),
    minWidth: MIN.width,
    minHeight: MIN.height,
    title: 'DialCatz',
    ...(mac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 18 }, vibrancy: 'sidebar' as const, backgroundColor: '#00000000' } : {}),
    // Windows and Linux (#87): no menu bar; the system buttons sit over the top right corner (Catzoid #76), the menu is
    // behind ☰. Linux also takes the window icon from here (an AppImage has no other).
    ...(isLinux ? { icon: join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'), 'icon.png') } : {}),
    ...(isWin || isLinux ? { titleBarStyle: 'hidden' as const, titleBarOverlay: titleBarOverlay(), backgroundColor: nativeTheme.shouldUseDarkColors ? '#1d1f24' : '#f6f7f9' } : {}),
    show: false,
    // plugins: the built-in PDF viewer for PDF responses.
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, contextIsolation: true, plugins: true },
  });
  const w = win;
  windowListens = false;
  w.once('ready-to-show', () => {
    if (at.maximized) w.maximize();
    w.show();
  });
  w.on('close', (e) => {
    // A collection run lives in the window: closing it stops the run, so ask first (not when quitting).
    if (closeGuard && !quitting) {
      const pick = dialog.showMessageBoxSync(w, { type: 'question', buttons: ['Keep the window open', 'Close and stop it'], defaultId: 0, cancelId: 0, message: closeGuard, detail: 'Closing the window stops it. Requests and results already done stay in History.' });
      if (pick === 0) return e.preventDefault();
      closeGuard = null;
    }
    saveBounds(w);
  });
  w.on('closed', () => {
    if (win === w) (win = null), (windowListens = false);
    closeGuard = null;
    // WebSocket connections belong to their tabs in the window: they close with it (the tabs reopen idle).
    sockets.closeAll();
  });
  // A reload starts over; an iframe in a response's preview must not (did-start-loading fires for those too).
  w.webContents.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) windowListens = false;
  });
  // Links in responses / docs open in the browser chosen in Settings (shared with the Catzoid apps), never inside the
  // app window.
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void openWeb(url, settings().browser).catch(() => shell.openExternal(url));
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(process.env.ELECTRON_RENDERER_URL ?? 'file://')) e.preventDefault();
  });
  if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void w.loadFile(join(__dirname, '../renderer/index.html'));
}

const send = (channel: string, payload: unknown) => win?.webContents.send(channel, payload);

/**
 * Links from DevCatz / DoCatz that arrive before the window listens (the link launched DialCatz, or reopened its
 * window) wait here; the window asks for them once its listeners are set (linksReady), and a reload starts over.
 */
let windowListens = false;
const waitingLinks: [string, unknown][] = [];
function sendLink(channel: string, payload: unknown): void {
  if (win && windowListens) send(channel, payload);
  else waitingLinks.push([channel, payload]);
}

function handleLink(raw: string): void {
  createWindow();
  try {
    const u = new URL(raw);
    if (u.hostname === 'open' && u.searchParams.get('site')) {
      // From DevCatz: show the import for that site (nothing happens without the user's click).
      const site = u.searchParams.get('site')!;
      if (/^[\w-]{1,64}$/.test(site)) sendLink('app:devcatz', site);
      return;
    }
    if (u.hostname === 'open' && u.searchParams.get('collection')) {
      // From DevCatz's mock page (#94): that collection, and with mock=1 its Mock server panel (nothing starts or stops).
      const workspaceId = u.searchParams.get('workspace') ?? '';
      const collectionId = u.searchParams.get('collection')!;
      if (/^[\w-]{1,64}$/.test(workspaceId) && /^[\w-]{1,64}$/.test(collectionId)) sendLink('app:openCollection', { workspaceId, collectionId, mock: u.searchParams.get('mock') === '1' });
      return;
    }
    if (u.hostname === 'open' && u.searchParams.get('docatz')) {
      // From DoCatz: show the import for that compose project (nothing happens without the user's click).
      const project = u.searchParams.get('docatz')!;
      const service = u.searchParams.get('service') ?? '';
      if (docatz.PROJECT_NAME.test(project)) sendLink('app:docatz', { project, service: /^[a-z0-9][a-z0-9_.-]{0,62}$/.test(service) ? service : '' });
      return;
    }
    if (u.hostname === 'ws') {
      // #99, from DevCatz / DoCatz (Open in DialCatz on a socket server): a new WebSocket tab, ready but not connected.
      // A secret never travels in a link: only a {{variable}} naming it does.
      const url = u.searchParams.get('url') ?? '';
      const mode = u.searchParams.get('mode') ?? 'raw';
      const secret = u.searchParams.get('secret') ?? '';
      const channels = u.searchParams.getAll('channel').filter((c) => /^[\w\-=@,.;]{1,164}$/.test(c)).slice(0, 20);
      const name = (u.searchParams.get('name') ?? '').slice(0, 80);
      if (/^wss?:\/\/[^\s]{1,2000}$/i.test(url) && ['raw', 'socketio', 'pusher'].includes(mode)) sendLink('app:openWs', { url, mode, channels, name, secret: /^\{\{[\w.-]{1,100}\}\}$/.test(secret) ? secret : '' });
      return;
    }
    if (u.hostname === 'mock' && u.searchParams.get('docatz')) {
      // From DoCatz's "Create mock server" (#94): a compose project's service. The window reuses the collection paired
      // with it, or asks before importing its routes, then starts its mock.
      const project = u.searchParams.get('docatz')!;
      const service = u.searchParams.get('service') ?? '';
      if (docatz.PROJECT_NAME.test(project) && /^[a-z0-9][a-z0-9_.-]{0,62}$|^$/.test(service)) sendLink('app:mockService', { project, service });
      return;
    }
    if (u.hostname === 'mock') {
      // From DevCatz's "Create mock server" (#94): a site's spec file. The window reuses the collection that follows it,
      // or asks before importing it, then starts its mock.
      const site = u.searchParams.get('site') ?? '';
      const spec = u.searchParams.get('spec') ?? '';
      const app = u.searchParams.get('app') ?? '';
      if (/^[\w-]{1,64}$/.test(site) && SPEC_PATH.test(spec) && !spec.split('/').includes('..') && /^[\w@.\- /]{0,200}$/.test(app) && !app.split('/').includes('..')) sendLink('app:mockSpec', { siteId: site, spec, app });
      return;
    }
    if (u.hostname === 'connect') {
      const server = u.searchParams.get('server') ?? '';
      const code = u.searchParams.get('code') ?? '';
      // Only shape checks here; the window shows the address and the user decides.
      if (!server || !/^[\w-]{6,128}$/.test(code)) throw new Error('missing or bad server / code');
      pendingConnect = { server: srv.normaliseUrl(server), code };
      send('app:connect', pendingConnect);
    }
  } catch (e) {
    console.warn(`dialcatz link ignored: ${raw} (${(e as Error).message})`);
  }
}

// A second copy (Windows starts one for every dialcatz:// click) hands its link to the first and ends here, before it
// starts anything of its own (reports, syncs, the window).
const primary = app.requestSingleInstanceLock();
if (!primary) app.exit(0);
// Windows: notifications and the taskbar group need the app id the installer gave the shortcut.
if (isWin) app.setAppUserModelId('com.mrcatz.dialcatz');
app.on('second-instance', (_e, argv) => {
  const link = argv.find((a) => a.startsWith('dialcatz://'));
  if (link) handleLink(link);
  else createWindow();
});
app.on('open-url', (e, url) => {
  e.preventDefault();
  if (app.isReady()) handleLink(url);
  else app.once('ready', () => handleLink(url));
});
app.on('activate', () => createWindow());
/** A Linux .deb set to install on quit, installed already (or tried) before this quit: the second before-quit goes on. */
let debOnQuitDone = false;
/** File → Exit (Ctrl+Q) was chosen: the user is there for a password prompt. */
let userQuit = false;
app.on('before-quit', (e) => {
  // Linux .deb with "Install when I quit": one password (polkit) before DialCatz goes, then quit again. Only when the
  // user quits — the window closed, or File → Exit — never on a system shutdown or logout (SIGTERM, every window still
  // open), where no one is there for the prompt. Electron handles SIGTERM itself, so a signal handler cannot tell.
  const byUser = userQuit || BrowserWindow.getAllWindows().every((w) => w.isDestroyed());
  if (!debOnQuitDone && byUser && updates.debOnQuit()) {
    e.preventDefault();
    debOnQuitDone = true;
    void updates.installOnQuitDeb().finally(() => app.quit());
    return;
  }
  mock.stopAll();
  quitting = true;
  if (win && !win.isDestroyed()) saveBounds(win);
  mcatzp?.quit();
  sockets.closeAll();
  live.stopAll();
});
/** The AppImage install window is up (#86): closing it for "Just run it" must not quit before the real window opens. */
let offeringInstall = false;
app.on('window-all-closed', () => {
  if (offeringInstall) return;
  if (process.platform !== 'darwin') app.quit();
});

let mcatzp: Mcatzp;
const windowReads = new Map<string, (data: unknown) => void>();
/** What only the window holds (open tabs, responses). No window, or none answering: there is nothing to read. */
function askWindow<T>(what: 'tabs' | 'response' | 'runState', tab: string | null): Promise<T | null> {
  if (!win || win.isDestroyed() || !windowListens) return Promise.resolve(null);
  const id = randomUUID();
  return new Promise((done) => {
    const timer = setTimeout(() => {
      windowReads.delete(id);
      done(null);
    }, 3000);
    windowReads.set(id, (data) => {
      clearTimeout(timer);
      done((data ?? null) as T | null);
    });
    send('app:mcatzpRead', { id, what, tab });
  });
}
/** What only the window can do (send, with its scripts and history). It opens when closed; a failure comes back as one. */
async function windowCommand(what: string, args: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
  createWindow();
  for (let i = 0; i < 100 && !windowListens; i++) await new Promise((r) => setTimeout(r, 100));
  if (!windowListens) throw new Error('The DialCatz window did not open');
  const id = randomUUID();
  return new Promise((done, fail) => {
    const finish = (run: () => void) => {
      clearTimeout(timer);
      windowReads.delete(id);
      run();
    };
    const timer = setTimeout(() => finish(() => fail(new Error('The DialCatz window did not answer in time'))), timeoutMs);
    // The client gave up: its send stops. A dropped connection does not stop work already allowed.
    signal?.addEventListener('abort', () => signal.reason === 'cancelled' && send('app:mcatzpCommand', { id: randomUUID(), what: 'cancelClient', args: {} }), { once: true });
    windowReads.set(id, (data) => {
      const r = data as { ok?: unknown; error?: string } | null;
      finish(() => (r?.error ? fail(new Error(r.error)) : done(r?.ok ?? null)));
    });
    send('app:mcatzpCommand', { id, what, args });
  });
}
let mcatzpInstalling: AbortController | null = null;
/** Settings' MCatzP badge: asked once a day while the switch is on, and whenever the page or an install has news. */
const MCATZP_UPDATE_EVERY_MS = 24 * 3600_000;
let mcatzpUpdate: string | null = null;
async function checkMcatzpUpdate(): Promise<void> {
  const next = settings().mcatzp.on ? await mcatzpSetup.availableUpdate().catch(() => mcatzpUpdate) : null;
  if (next === mcatzpUpdate) return;
  mcatzpUpdate = next;
  send('app:mcatzpUpdate', next);
}
const mcatzpClient = (id: unknown) => {
  const known = MCATZP_TARGETS.find((t) => t === id);
  if (!known) throw new Error('Unknown client');
  return known;
};

function api(): DialCatzApi {
  return {
    appInfo: async () => ({
      version: app.getVersion(),
      platform: process.platform,
      dataDir: dataDir(),
      site: siteBase(),
      arch: process.arch,
      os: systemVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
    }),
    settings: async () => settings(),
    setSettings: async (patch) => {
      const next = setSettings(patch);
      if (patch.mcatzp) {
        if (patch.mcatzp.on !== undefined) {
          await mcatzp.set(next.mcatzp.on);
          void checkMcatzpUpdate();
        }
        mcatzp.scopesChanged();
      }
      return next;
    },
    setAiKey: (provider, key) => setAiKey(provider, key),

    workspaces: async () => ws.list(),
    workspace: async (id) => ws.load(id),
    createWorkspace: async (name) => ws.create(name),
    renameWorkspace: async (id, name) => {
      const w = ws.load(id);
      const n = String(name ?? '').trim().slice(0, 120);
      if (!n) throw new Error('Give the workspace a name');
      if (w.serverId) {
        if (w.role !== 'owner') throw new Error('Only the workspace’s owner (or the server admin) can rename a team workspace');
        const r = await srv.renameRemote(id, n);
        send('app:workspaces', null);
        return r;
      }
      return ws.save({ ...w, name: n });
    },
    openFolderWorkspace: async () => {
      const r = await openDialog(win, { title: 'Open a folder as a workspace (an empty one starts a new workspace)', buttonLabel: 'Open', properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled || !r.filePaths[0]) return null;
      return ws.openFolder(r.filePaths[0]);
    },
    useFolder: async (id) => {
      const r = await openDialog(win, { title: 'Choose the folder for this workspace (inside a Git repository to share it)', buttonLabel: 'Use this folder', properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled || !r.filePaths[0]) return null;
      return ws.useFolder(id, r.filePaths[0]);
    },
    stopUsingFolder: async (id) => ws.stopUsingFolder(id),
    folderGitStatus: async (id, fetch) => git.status(folderOf(id), fetch === true),
    folderGitDiff: async (id, path) => git.diff(folderOf(id), String(path ?? '')),
    folderGitCommit: async (id, message) => {
      const f = folderOf(id);
      await git.commit(f, String(message ?? ''));
      return git.status(f);
    },
    folderGitPull: async (id) => {
      const f = folderOf(id);
      const r = await git.pull(f);
      // The folder changed under the workspace: read it now (the watch would, a moment later).
      ws.folderChanged(id);
      return { status: await git.status(f), ...r };
    },
    folderGitPush: async (id) => {
      const f = folderOf(id);
      await git.push(f);
      return git.status(f);
    },
    folderGitInit: async (id) => {
      const f = folderOf(id);
      await git.init(f);
      return git.status(f);
    },
    folderGitAbortMerge: async (id) => {
      const f = folderOf(id);
      await git.abortMerge(f);
      ws.folderChanged(id);
      return git.status(f);
    },
    gitInstall: async () => {
      const r = await installGit();
      await repos.refreshVersion();
      return r;
    },
    gitUpdateCheck: (force) => checkGitUpdate(!!force),
    gitUpdate: async () => {
      const r = await updateGit();
      await repos.refreshVersion();
      return r;
    },
    gitState: async () => {
      await repos.pollAll();
      return repos.state();
    },
    gitWatch: async (on) => {
      repos.watch(on === true);
      return repos.state();
    },
    gitRepoAdd: async () => {
      const r = await openDialog(win, { title: 'Add a repository (or a folder to start Git in)', buttonLabel: 'Add', properties: ['openDirectory'] });
      if (r.canceled || !r.filePaths[0]) return null;
      return repos.add(r.filePaths[0]);
    },
    gitRepoRemove: async (id) => repos.remove(String(id)),
    gitRepoLog: async (id) => repos.log(String(id)),
    gitRevealRepo: async (id) => {
      await shell.openPath(repos.pathOf(String(id)));
    },
    gitOpenWorkspace: async (id) => {
      const root = repos.pathOf(String(id));
      const dir = workspaceIn(root) ?? join(root, 'dialcatz');
      const w = ws.openFolder(dir);
      void repos.pollAll();
      // A new one is named after the repository, not after its folder ("dialcatz").
      return (w.name === 'dialcatz' ? ws.save({ ...w, name: repos.state().repos.find((r) => r.id === id)?.name ?? w.name }) : w).id;
    },
    gitPickFolder: async (start) => {
      const r = await openDialog(win, { title: 'Clone into this folder', buttonLabel: 'Choose', defaultPath: existsSync(String(start)) ? String(start) : undefined, properties: ['openDirectory', 'createDirectory'] });
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    gitStatus: (id) => repos.status(id),
    gitInit: (id) => repos.init(id),
    gitDiff: (id, file, staged) => repos.diff(id, String(file), staged === true),
    gitStage: (id, files) => repos.stage(id, (files ?? []).map(String)),
    gitUnstage: (id, files) => repos.unstage(id, (files ?? []).map(String)),
    gitDiscard: async (id, files) => {
      const list = (files ?? []).map(String);
      const { response } = await messageBox(win, {
        type: 'warning',
        buttons: ['Discard', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message: list.length === 1 ? `Discard the changes to ${list[0]}?` : `Discard the changes to ${list.length} files?`,
        detail: 'Edits are lost and new (untracked) files are deleted. This cannot be undone.',
      });
      if (response === 0) await repos.discard(id, list);
    },
    gitCommit: (id, message, amend) => repos.commit(id, String(message ?? ''), amend === true),
    gitSync: (id, action) => repos.sync(id, action),
    gitCancel: async (id) => repos.cancel(id),
    gitLog: (id, search, skip, ref) => repos.history(id, String(search ?? ''), Number(skip) || 0, ref ? String(ref) : undefined),
    gitShow: (id, sha) => repos.show(id, String(sha)),
    gitBranches: (id) => repos.branches(id),
    gitBranch: (id, action, name, from) => repos.branch(id, action, String(name), from ? String(from) : undefined),
    gitStashes: (id) => repos.stashes(id),
    gitStash: (id, action, arg) => repos.stash(id, action, String(arg ?? '')),
    gitTags: (id) => repos.tags(id),
    gitTag: (id, action, name, message) => repos.tag(id, action, String(name), message ? String(message) : undefined),
    gitOperation: (id, action, onto) => repos.operation(id, action, onto ? String(onto) : undefined),
    gitSquash: (id, onto, message) => repos.squash(id, String(onto), String(message ?? '')),
    gitCherryPick: (id, sha) => repos.cherryPick(id, String(sha)),
    gitRevert: (id, sha) => repos.revert(id, String(sha)),
    gitReset: (id, mode, sha) => repos.reset(id, mode, String(sha)),
    gitRestoreFile: (id, file, sha) => repos.restoreFile(id, String(file), String(sha)),
    gitOpenFile: (id, file) => repos.openFile(id, String(file)),
    gitIgnoreSuggestions: (id) => repos.ignoreSuggestions(id),
    gitIgnoreAdd: (id, lines) => repos.ignoreAdd(id, (lines ?? []).map(String)),
    gitignoreRead: (id) => repos.gitignoreRead(id),
    gitignoreSave: (id, content) => repos.gitignoreSave(id, String(content ?? '')),
    gitSetIdentity: (id, name, email, global) => repos.setIdentity(id, String(name ?? ''), String(email ?? ''), global === true),
    gitAddRemote: (id, name, url) => repos.addRemote(id, String(name ?? ''), String(url ?? '')),
    gitWorktrees: (id) => repos.worktrees(id),
    gitWorktreeAdd: async (id, branch, create, from) => {
      const root = repos.pathOf(String(id));
      const r = await saveDialog(win, { title: 'Folder for the new worktree', buttonLabel: 'Create worktree', defaultPath: join(dirname(root), `${basename(root)}-${String(branch).replace(/[^\w.-]+/g, '-')}`), properties: ['createDirectory'] });
      if (r.canceled || !r.filePath) return null;
      return repos.worktreeAdd(id, r.filePath, String(branch ?? ''), create === true, from ? String(from) : undefined);
    },
    gitWorktreeRemove: (id, path, force) => repos.worktreeRemove(id, String(path), force === true),
    gitWorktreePrune: (id) => repos.worktreePrune(id),
    gitPulls: (id) => repos.pulls(id),
    gitCreatePull: (id, title, body, base, draft) => repos.createPull(id, String(title ?? ''), String(body ?? ''), String(base ?? ''), draft === true),
    gitCheckoutPull: (id, pull) => repos.checkoutPull(id, pull),
    gitAddAccount: async (kind, baseUrl, token, username) => {
      const a = await gitHosts.addAccount(kind, String(baseUrl ?? ''), String(token ?? ''), String(username ?? ''));
      repos.changed();
      return a;
    },
    gitRemoveAccount: async (accountId) => {
      await gitHosts.removeAccount(String(accountId));
      repos.changed();
    },
    gitRepos: (accountId, search) => gitHosts.repos(String(accountId), String(search ?? '')),
    gitSshKeys: () => gitHosts.sshKeys(),
    gitSshGenerate: (email) => gitHosts.sshGenerate(String(email ?? '')),
    gitSshAddToAccount: (accountId, keyPath, title) => gitHosts.sshAddToAccount(String(accountId), String(keyPath), String(title ?? '')),
    gitClone: (url, parent, name, branch, shallow) => repos.cloneRepo(String(url ?? ''), String(parent ?? ''), String(name ?? ''), String(branch ?? ''), shallow === true),
    gitCancelClone: async () => repos.cancelClone(),
    gitDismissClone: async () => repos.dismissClone(),
    gitAccounts: async () => gitHosts.listAccounts(),
    gitCreateRemoteRepo: (accountId, name, priv, description) => gitHosts.createRepo(String(accountId), String(name ?? ''), priv !== false, String(description ?? '')),
    gitDevCatzAccounts: async () => gitHosts.devcatzAccounts(),
    gitImportDevCatz: async () => {
      const n = await gitHosts.importDevCatz();
      repos.changed();
      return n;
    },
    folderGitConnect: async (id, url) => {
      const f = folderOf(id);
      const r = await git.connect(f, String(url ?? ''));
      ws.folderChanged(id);
      void repos.pollAll();
      return { status: await git.status(f), ...r };
    },
    createFolderWorkspace: async (name, parent, folderName) => {
      const n = String(name ?? '').trim().slice(0, 120);
      const f = String(folderName ?? '').trim();
      if (!n) throw new Error('Name the workspace');
      if (!f || !/^[\w .-]+$/.test(f) || f.startsWith('.') || /[. ]$/.test(f)) throw new Error('Folder name: letters, digits, spaces, . _ - (not ending in a dot or space)');
      const dir = join(String(parent ?? ''), f);
      if (!existsSync(String(parent ?? ''))) throw new Error(`${parent} does not exist`);
      if (existsSync(join(dir, 'dialcatz.yml'))) throw new Error('That folder already holds a DialCatz workspace: open it with “Open a folder…” instead');
      const w = ws.openFolder(dir);
      return w.name === n ? w : ws.save({ ...w, name: n });
    },
    pickFolder: async (title, start) => {
      const r = await openDialog(win, { title: String(title ?? 'Choose a folder'), buttonLabel: 'Choose', defaultPath: existsSync(String(start)) ? String(start) : undefined, properties: ['openDirectory', 'createDirectory'] });
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    teamAdminUrl: async (id) => srv.adminUrl(String(id)),
    appMenu: async (x, y) => appMenuPopup(Number(x), Number(y)),
    menuShortcuts: async () => menuShortcuts(),
    menuKey: async (key) => menuKey(String(key)),
    revealFolder: async (id) => {
      const f = ws.load(id).folder;
      if (f) await shell.openPath(f);
    },
    deleteWorkspace: async (id) => {
      if (ws.load(id).serverId) throw new Error('Hide a team workspace from the Team page instead');
      ws.remove(id);
      // Not shared with MCatzP any more: a deleted workspace's id stayed in Settings → MCatzP's list (Windows PC, 2026-11-10).
      const shared = settings().mcatzp.workspaces;
      if (shared.includes(id)) {
        setSettings({ mcatzp: { workspaces: shared.filter((w) => w !== id) } });
        send('app:settings', settings());
      }
      // The last personal one gone: an empty one takes its place (there is always somewhere to work).
      if (!ws.list().some((w) => !w.serverId)) ws.create('Personal');
    },
    saveItems: async (id, items) => ws.saveItems(id, items),
    deleteItems: async (id, ids) => ws.deleteItems(id, ids),
    saveEnvironment: async (id, env) => ws.saveEnvironment(id, env),
    deleteEnvironment: async (id, envId) => ws.deleteEnvironment(id, envId),
    setActiveEnvironment: async (id, envId) => ws.setActiveEnvironment(id, envId),
    saveGlobals: async (id, globals) => ws.saveGlobals(id, globals),
    saveLayout: async (id, layout) => ws.saveLayout(id, layout),
    // A bare http(s) address: the document it serves (an OpenAPI one keeps following that address, #92).
    importText: async (id, text) => (/^https?:\/\/\S+$/.test(text.trim()) ? doImport(id, await fetchSpecText(text.trim()), { kind: 'url', path: text.trim() }) : doImport(id, text)),
    importFile: async (id) => {
      const r = await openDialog(win, {
        title: 'Import a collection, environment or export',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Collections, environments, exports (JSON, YAML, zip)', extensions: ['json', 'yaml', 'yml', 'zip'] }],
      });
      if (r.canceled || !r.filePaths.length) return null;
      // One collection file goes straight in; an export (zip), several files or an environment go through the pick list.
      if (r.filePaths.length === 1 && !/\.zip$/i.test(r.filePaths[0])) {
        const text = readFileSync(r.filePaths[0], 'utf8');
        if (!isVariablesFile(text)) return { kind: 'collection' as const, ...doImport(id, text, { kind: 'file', path: r.filePaths[0] }) };
      }
      const found = await postman.read(r.filePaths);
      if (!found.collections.length && !found.environments.length && !found.globals.length) throw new Error(`No collections or environments in there${found.skipped.length ? ` (${found.skipped.length} file(s) skipped)` : ''}`);
      return { kind: 'choice' as const, choice: keepExport(found) };
    },
    copyCollection: async (fromId, collectionId, toId, mode, name) => {
      if (fromId === toId && mode !== 'new') throw new Error('Pick another workspace');
      if (!['new', 'replace', 'merge'].includes(mode)) throw new Error('Unknown copy mode');
      const data = exportCollection(ws.load(fromId).items, collectionId);
      const plan = copyPlan(ws.load(toId).items, data, mode, String(name ?? ''));
      if (plan.remove.length) ws.deleteItems(toId, plan.remove);
      const w = ws.saveItems(toId, plan.save);
      // A team workspace sends the copy now rather than at the next minute's sync.
      if (w.serverId) void srv.sync(toId).then(() => send('app:workspaces', null));
      return { workspace: w, collectionId: plan.collectionId };
    },
    specCheck: async (id, collectionId) => specCheck(id, String(collectionId)),
    specApply: async (id, collectionId, pick) => specApplyNow(id, String(collectionId), pick),
    specFollow: async (id, collectionId, how, url) => {
      const { col } = specCollection(id, String(collectionId));
      let link: SpecLink;
      if (how === 'url') {
        const u = String(url ?? '').trim();
        importSpec(await fetchSpecText(u));
        link = { kind: 'url', path: u, hash: '' };
      } else {
        const r = await openDialog(win, { title: 'Choose the OpenAPI or Swagger file this collection follows', properties: ['openFile'], filters: [{ name: 'OpenAPI / Swagger (JSON, YAML)', extensions: ['json', 'yaml', 'yml'] }] });
        if (r.canceled || !r.filePaths.length) return null;
        importSpec(readSpecFile(r.filePaths[0]));
        link = { kind: 'file', path: r.filePaths[0], hash: '' };
      }
      // No hash yet: the first review shows how the collection differs from the spec it now follows.
      ws.saveItems(id, [{ ...col, spec: link }]);
      return specCheck(id, col.id);
    },
    specUnfollow: async (id, collectionId) => {
      const { col } = specCollection(id, String(collectionId));
      const next = { ...col };
      delete next.spec;
      const w = ws.saveItems(id, [next]);
      if (w.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
      return w;
    },
    specStale: async (id) => specStale(id),
    specScanFolder: async (id) => {
      const r = await openDialog(win, { title: 'Choose a project folder to look for OpenAPI files in', properties: ['openDirectory'] });
      if (r.canceled || !r.filePaths.length) return null;
      const folder = r.filePaths[0];
      const found = scanFolder(folder);
      scanned = new Set(found.map((f) => resolvePath(f.file)));
      const items = ws.load(id).items;
      return { folder, found: found.map((f) => ({ ...f, collection: items.find((i) => i.kind === 'collection' && i.spec?.kind === 'file' && resolvePath(i.spec.path) === resolvePath(f.file))?.name ?? null })) };
    },
    specImportFile: async (id, file) => {
      // Only a file the folder scan found: the window never names an arbitrary path to read.
      const f = resolvePath(String(file));
      if (!scanned.has(f)) throw new Error('Look in the folder again first');
      const text = readSpecFile(f);
      importSpec(text);
      const r = doImport(id, text, { kind: 'file', path: f });
      if (r.workspace.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
      return r;
    },
    browsers: async () => {
      await refreshBrowsers().catch(() => false);
      return browsersState();
    },
    mockList: async () => mock.list().map((m) => {
      const d = devcatz.mockDomain(m.workspaceId, m.collectionId);
      const k = docatz.mockDomain(m.workspaceId, m.collectionId);
      return { ...m, ...(d ? { devcatz: d } : {}), ...(k ? { docatz: k } : {}) };
    }),
    mockStart: async (id, collectionId, port) => {
      const { col } = specCollection(id, String(collectionId));
      const p = Number(port) || undefined;
      if (p !== undefined && (!Number.isInteger(p) || p < 1024 || p > 65535)) throw new Error('Pick a port from 1024 to 65535');
      return mock.start(id, col.id, col.name, () => {
        const w = ws.load(id);
        const c = w.items.find((i) => i.id === col.id);
        return c ? { items: w.items, name: c.name } : null;
      }, p, await mockMeta(col), new Set([...devcatz.usedPorts(), ...(await docatz.usedPorts())]));
    },
    mockSiteSpec: async (siteId, spec, appArg) => {
      const { site, file } = siteSpecFile(String(siteId), String(spec));
      const app = String(appArg ?? '') || dclink.appOfSpec(site, String(spec));
      // A collection that follows the file, else one paired with the site's app (its link, devcatzlink.ts).
      let fallback: { workspaceId: string; collectionId: string; name: string } | null = null;
      for (const s of ws.list()) {
        let items: TreeItem[];
        try {
          items = ws.load(s.id).items;
        } catch {
          continue; // a workspace that cannot be read now (its folder gone) is skipped, not the whole lookup
        }
        for (const col of items.filter((i) => i.kind === 'collection')) {
          if (col.spec?.kind === 'file' && resolvePath(col.spec.path) === file) return { site: site.name, file, found: { workspaceId: s.id, collectionId: col.id, name: col.name } };
          if (!fallback && (await dclink.linkedTo(col, site, app))) fallback = { workspaceId: s.id, collectionId: col.id, name: col.name };
        }
      }
      return { site: site.name, file, found: fallback };
    },
    mockServiceSpec: async (project, service) => {
      const p = docatz.project(String(project));
      const svc = dklink.serviceOf(p, String(service ?? ''));
      for (const s of ws.list()) {
        let items: TreeItem[];
        try {
          items = ws.load(s.id).items;
        } catch {
          continue;
        }
        for (const col of items.filter((i) => i.kind === 'collection'))
          if (await dklink.linkedTo(col, p, svc)) return { project: p.name, service: svc, found: { workspaceId: s.id, collectionId: col.id, name: col.name } };
      }
      return { project: p.name, service: svc, found: null };
    },
    docatzLinks: async (id) => {
      const out: Record<string, { project: string | null; service: string; here: boolean }> = {};
      for (const c of ws.load(id).items.filter((i) => i.kind === 'collection')) {
        const l = dklink.linkOf(c);
        if (!l) continue;
        const p = await dklink.projectOf(l);
        out[c.id] = { project: p?.name ?? null, service: p ? dklink.serviceOf(p, l.service) : l.service, here: !!p };
      }
      return out;
    },
    docatzLinkSet: async (id, collectionId, project, service) => {
      const { col } = specCollection(id, String(collectionId));
      const next: TreeItem = { ...col };
      if (project === null) {
        delete next.docatz;
        if (next.origin?.startsWith('docatz:')) delete next.origin;
      } else next.docatz = await dklink.makeLink(docatz.project(String(project)), String(service ?? ''));
      const w = ws.saveItems(id, [next]);
      if (w.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
      return w;
    },
    mockOpenIn: async (id, collectionId, which) => {
      const d = which === 'docatz' ? docatz.mockDomain(String(id), String(collectionId)) : devcatz.mockDomain(String(id), String(collectionId));
      if (!d) throw new Error(`${which === 'docatz' ? 'DoCatz' : 'DevCatz'} has not picked this mock up yet`);
      await shell.openExternal(d.link);
    },
    devcatzLinks: async (id) => {
      const out: Record<string, { site: string | null; app: string; here: boolean }> = {};
      for (const c of ws.load(id).items.filter((i) => i.kind === 'collection')) {
        const l = dclink.linkOf(c);
        if (!l) continue;
        const site = await dclink.siteOf(l);
        out[c.id] = { site: site?.name ?? null, app: site ? dclink.appDir(site, l.app) : l.app, here: !!site };
      }
      return out;
    },
    devcatzLinkSet: async (id, collectionId, siteId, app) => {
      const { col } = specCollection(id, String(collectionId));
      const next: TreeItem = { ...col };
      if (siteId === null) {
        delete next.devcatz;
        // An older import's origin would pair it again: it goes too (merging DevCatz routes then makes a new collection).
        if (next.origin?.startsWith('devcatz:')) delete next.origin;
      } else next.devcatz = await dclink.makeLink(devcatz.site(String(siteId)), String(app ?? ''));
      const w = ws.saveItems(id, [next]);
      if (w.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
      return w;
    },
    mockSiteImport: async (id, siteId, spec) => {
      const { site, file } = siteSpecFile(String(siteId), String(spec));
      const text = readSpecFile(file);
      importSpec(text);
      const r0 = doImport(id, text, { kind: 'file', path: file });
      // Paired with the site's app from the start, like a site import.
      const col = r0.workspace.items.find((i) => i.id === r0.collectionId)!;
      const r = { ...r0, workspace: ws.saveItems(id, [{ ...col, devcatz: await dclink.makeLink(site, dclink.appOfSpec(site, String(spec))) }]) };
      if (r.workspace.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
      return { workspace: r.workspace, collectionId: r.collectionId };
    },
    mockStop: async (id, collectionId) => {
      await mock.stop(id, String(collectionId));
      // Nothing answers there any more: the collection goes back to what it used before "Send requests here".
      restoreMockEnv(id, String(collectionId));
    },
    mockEnvironment: async (id, collectionId) => {
      const { w, col } = specCollection(id, String(collectionId));
      const m = mock.list().find((x) => x.workspaceId === id && x.collectionId === col.id);
      if (!m) throw new Error('Start the mock first');
      // The variable the collection's requests start with ({{baseUrl}}, or {{<service>Url}} from DoCatz's "All").
      const own = w.items.find((i) => i.kind === 'request' && i.request && under(w.items, col.id).has(i.id))?.request?.url.match(/^\{\{([^}]+)\}\}/)?.[1] ?? 'baseUrl';
      const name = `Mock · ${col.name}`;
      const env = w.environments.find((e) => e.name === name);
      const vars = [{ key: own, value: m.url, enabled: true, secret: false }, ...(env?.variables.filter((v) => v.key !== own) ?? [])];
      const saved = ws.saveEnvironment(id, { id: env?.id ?? uid('e_'), name, variables: vars, shared: env?.shared });
      const envId = saved.environments.find((e) => e.name === name)!.id;
      // What it used before, to switch back (Switch back, or stopping the mock): the collection's own environment when it
      // picks one (that one wins over the workspace's), else the workspace's active one.
      const pinned = col.environmentId !== undefined;
      const before = store.extra<Record<string, MockEnvBefore>>(MOCK_ENV_BEFORE) ?? {};
      const key = `${id}:${col.id}`;
      if ((pinned ? col.environmentId : saved.activeEnvironmentId) !== envId) {
        before[key] = { pinned, envId: pinned ? (col.environmentId ?? null) : saved.activeEnvironmentId };
        store.setExtra(MOCK_ENV_BEFORE, before);
      }
      const next = pinned ? ws.saveItems(id, [{ ...col, environmentId: envId }]) : ws.setActiveEnvironment(id, envId);
      if (next.serverId && pinned) void srv.sync(id).then(() => send('app:workspaces', null));
      return next;
    },
    mockEnvironmentRestore: async (id, collectionId) => restoreMockEnv(id, String(collectionId)),
    devcatzSites: async () => ({ installed: devcatz.installed(), sites: devcatz.sites() }),
    dbcatzInfo: async () => ({ installed: dbcatz.installed(), ...dbcatz.connections() }),
    dbcatzOpen: (target) => dbcatz.open(target),
    saveDbTarget: async (id, collectionId, database, requestId, table) => ws.saveDbTarget(id, String(collectionId), database, requestId ? String(requestId) : null, table == null ? null : String(table)),
    devcatzWorkspace: async (siteId, create) => {
      const site = devcatz.site(String(siteId));
      const dir = devcatz.workspaceFolder(site.path);
      if (!create && !existsSync(join(dir, 'dialcatz.yml'))) return null;
      const w = ws.openFolder(dir);
      // A new one is named after the site, not after its folder ("dialcatz").
      return w.name === 'dialcatz' ? ws.save({ ...w, name: site.name }) : w;
    },
    devcatzImport: async (id, siteId, what) => {
      const site = devcatz.site(String(siteId));
      let w = ws.load(id);
      const envName = `DevCatz · ${site.name}`;
      let collectionId: string | null = null;
      let requests = 0;
      let source: string | null = null;
      let merged = false;
      if (what.routes) {
        const r = await devcatz.routes(site, what.app);
        const dir = devcatz.pickApp(site, what.app)?.dir ?? '';
        const origin = `devcatz:${site.id}:${dir}`;
        // Paired already (a teammate's copy: the same Git remote, another site id here): the routes go there.
        let into = what.into?.[dir] ?? undefined;
        if (!into && !w.items.some((i) => i.kind === 'collection' && i.origin === origin)) {
          for (const c of w.items.filter((i) => i.kind === 'collection')) if (await dclink.linkedTo(c, site, dir)) (into = c.id);
        }
        // Imported before: the new routes join that collection, the user's requests stay as they are.
        const placed = placeRoutes(id, w, r, origin, envName, into);
        ({ w, collectionId, requests, merged } = placed);
        source = r.source;
        // The pairing every DevCatz feature matches on (devcatzlink.ts).
        const col = w.items.find((i) => i.id === collectionId);
        if (col) w = ws.saveItems(id, [{ ...col, devcatz: await dclink.makeLink(site, dir) }]);
      }
      if (what.environment) w = linkEnvironment(id, devcatzEnvironment(id, w, site, what.app, what.envVars), envName, collectionId ? [collectionId] : []);
      if (w.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
      return { workspace: w, collectionId, requests, source, merged };
    },
    importedBefore: async (id, from, key) => {
      const w = ws.load(id);
      if (from === 'docatz') {
        const p = docatz.projects().find((x) => x.name === key);
        if (!p) return [];
        const paired: { collectionId: string; name: string; key: string; requests: number }[] = [];
        for (const c of w.items.filter((i) => i.kind === 'collection' && !i.origin?.startsWith(`docatz:${p.name}:`))) {
          const l = dklink.linkOf(c);
          if (l && (await dklink.linkedTo(c, p, l.service))) paired.push({ collectionId: c.id, name: c.name, key: dklink.serviceOf(p, l.service), requests: countRequests(w, c.id) });
        }
        // Before origins were kept: "<project>" (one service) or "<project> · <service>".
        return [...paired, ...importedFrom(w, `docatz:${p.name}:`, `DoCatz · ${p.name}`, (n) => (n === p.name ? (docatz.pickService(p)?.service ?? '') : n.startsWith(`${p.name} · `) ? n.slice(p.name.length + 3) : null)).map((x) => ({ collectionId: x.col.id, name: x.col.name, key: x.key, requests: countRequests(w, x.col.id) }))];
      }
      const site = devcatz.sites().find((x) => x.id === key);
      if (!site) return [];
      // Paired through the Git remote (imported on another computer, synced here): they count too.
      const paired: { collectionId: string; name: string; key: string; requests: number }[] = [];
      for (const c of w.items.filter((i) => i.kind === 'collection' && !i.origin?.startsWith(`devcatz:${site.id}:`))) {
        const l = dclink.linkOf(c);
        if (l && (await dclink.linkedTo(c, site, l.app))) paired.push({ collectionId: c.id, name: c.name, key: dclink.appDir(site, l.app), requests: countRequests(w, c.id) });
      }
      return [...paired, ...importedFrom(w, `devcatz:${site.id}:`, `DevCatz · ${site.name}`, (n) => {
        if (n === site.name) return devcatz.pickApp(site)?.dir ?? '';
        const label = n.startsWith(`${site.name} · `) ? n.slice(site.name.length + 3) : null;
        return label === null ? null : (site.apps.find((a) => devcatz.appLabel(a) === label)?.dir ?? null);
      }).map((x) => ({ collectionId: x.col.id, name: x.col.name, key: x.key, requests: countRequests(w, x.col.id) }))];
    },
    docatzProjects: async () => ({ installed: docatz.installed(), engine: docatz.engineRunning(), projects: docatz.projects() }),
    docatzOpen: async (name) => void (await shell.openExternal(docatz.link(docatz.project(String(name))))),
    docatzImport: async (id, name, what) => {
      const p = docatz.project(String(name));
      // A stopped project has no addresses yet (DoCatz gives them while it runs): nothing useful to make.
      if (!p.running) throw new Error(`${p.name} is not running, so its services have no addresses yet. Start it in DoCatz, then import again.`);
      // '*': every API service, a collection each (their requests go to {{<service>Url}}).
      const all = what.service === '*' && p.services.length > 1;
      const service = what.service && what.service !== '*' ? String(what.service) : undefined;
      let w = ws.load(id);
      const envName = `DoCatz · ${p.name}`;
      let requests = 0;
      let source: string | null = null;
      let skipped: string[] = [];
      let merged = false;
      const collectionIds: string[] = [];
      if (what.routes) {
        const got = all ? await docatz.routesAll(p) : { collections: [{ ...(await docatz.routes(p, service)), service: docatz.pickService(p, service)?.service ?? '' }], skipped: [] };
        skipped = got.skipped;
        // Imported before: the new routes join that collection, the user's requests stay as they are.
        for (const r of got.collections) {
          const origin = `docatz:${p.name}:${r.service}`;
          // Paired already (another computer's copy: the same Git remote): the routes go there.
          let into = what.into?.[r.service] ?? undefined;
          if (!into && !w.items.some((i) => i.kind === 'collection' && i.origin === origin)) {
            for (const c of w.items.filter((i) => i.kind === 'collection')) if (await dklink.linkedTo(c, p, r.service)) (into = c.id);
          }
          const placed = placeRoutes(id, w, r, origin, envName, into);
          w = placed.w;
          const col = w.items.find((i) => i.id === placed.collectionId);
          if (col) w = ws.saveItems(id, [{ ...col, docatz: await dklink.makeLink(p, r.service) }]);
          collectionIds.push(placed.collectionId);
          requests += placed.requests;
          merged ||= placed.merged;
        }
        source = got.collections.length > 1 ? `${got.collections.length} services` : (got.collections[0]?.source ?? null);
      }
      if (what.environment) w = linkEnvironment(id, docatzEnvironment(id, w, p, service, what.envVars), envName, collectionIds);
      if (w.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
      return { workspace: w, collectionId: collectionIds[0] ?? null, requests, source, skipped, merged };
    },
    postmanReadExport: async (how) => {
      const r = await openDialog(win, {
        title: how === 'folder' ? 'Choose the folder of an export' : 'Choose a Postman or DialCatz export (zip) or exported JSON files',
        properties: how === 'folder' ? ['openDirectory'] : ['openFile', 'multiSelections'],
        filters: how === 'folder' ? undefined : [{ name: 'Postman export', extensions: ['zip', 'json'] }],
      });
      if (r.canceled || !r.filePaths.length) return null;
      const found = await postman.read(r.filePaths);
      if (!found.collections.length && !found.environments.length && !found.globals.length) throw new Error(`No Postman collections or environments in there${found.skipped.length ? ` (${found.skipped.length} file(s) skipped)` : ''}`);
      return keepExport(found);
    },
    appExportRead: async (which, how) => {
      const name = which === 'insomnia' ? 'Insomnia' : which === 'yaak' ? 'Yaak' : 'Hoppscotch';
      const folder = how === 'folder';
      const r = await openDialog(win, { title: folder ? `Choose the folder ${name} keeps its files in` : `Choose files exported from ${name}`, properties: folder ? ['openDirectory'] : ['openFile', 'multiSelections'], filters: folder ? undefined : [{ name: `${name} export`, extensions: which === 'insomnia' ? ['yaml', 'yml', 'json'] : ['json'] }] });
      if (r.canceled || !r.filePaths.length) return null;
      const found = await postman.read(r.filePaths);
      if (!found.collections.length && !found.environments.length && !found.globals.length) throw new Error(`Nothing from ${name} in there`);
      return keepExport(found);
    },
    brunoRead: async () => {
      const r = await openDialog(win, { title: 'Choose a Bruno collection, or a folder that holds some', properties: ['openDirectory'] });
      if (r.canceled || !r.filePaths[0]) return null;
      const found = bruno.findCollections(r.filePaths[0]).map((f) => ({ ...f, col: bruno.readCollection(f.path) }));
      if (!found.length) throw new Error('No Bruno collection in that folder (a folder with bruno.json or opencollection.yml)');
      brunoFound = { token: uid('bx_'), list: found.map((f) => f.col) };
      return { token: brunoFound.token, folder: r.filePaths[0], collections: found.map((f, i) => ({ id: String(i), name: f.col.root.name, path: relativePath(r.filePaths[0], f.path) || '.', format: f.format, requests: f.col.items.filter((x) => x.kind === 'request').length, environments: f.col.environments.map((e) => e.name), notes: f.col.notes })) };
    },
    brunoImport: async (id, token, pick) => {
      if (!brunoFound || brunoFound.token !== token) throw new Error('Choose the Bruno folder again');
      const ids = new Set((Array.isArray(pick) ? pick : []).map(String));
      const cols = brunoFound.list.filter((_, i) => ids.has(String(i)));
      if (!cols.length) throw new Error('Choose at least one collection');
      let w = ws.load(id);
      const environments: string[] = [];
      for (const c of cols) {
        const mine = bringEnvironments(id, c.root.name, c.environments);
        w = ws.load(id);
        environments.push(...mine.map((e) => e.name));
        const sort = w.items.filter((i) => i.kind === 'collection').length;
        const root = { ...c.root, sort, ...(mine.length ? { environmentId: mine[0].id } : {}), bruno: { ...c.root.bruno!, environments: Object.fromEntries(c.environments.map((e, n) => [e.name, mine[n].id])) } };
        w = ws.saveItems(id, [root, ...c.items]);
      }
      brunoFound = null;
      if (w.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
      return { workspace: w, summary: { collections: cols.map((c) => ({ id: c.root.id, name: c.root.name, requests: c.items.filter((i) => i.kind === 'request').length, notes: c.notes })), environments } };
    },
    brunoCheck: async (id, collectionId, pickAgain) => {
      let w = ws.load(id);
      let col = brunoCollection(w, String(collectionId));
      if (pickAgain === true) {
        const r = await openDialog(win, { title: `Choose the Bruno folder of ${col.name}`, properties: ['openDirectory'] });
        if (r.canceled || !r.filePaths[0]) return null;
        bruno.readCollection(r.filePaths[0]);
        col = { ...col, bruno: { ...col.bruno!, folder: r.filePaths[0] } };
        w = ws.saveItems(id, [col]);
      }
      const folder = col.bruno!.folder ?? '';
      if (!folder || !existsSync(folder)) throw new Error(`The Bruno folder is not there any more: ${folder}. Choose it again.`);
      const fresh = bruno.readCollection(folder);
      brunoFresh = { workspaceId: id, collectionId: col.id, fresh };
      return { collectionId: col.id, folder, ...brunosync.brunoDiff(w.items, col, fresh), environments: brunosync.newVariables(brunoEnvironments(w, col, fresh), fresh.environments).says, notes: fresh.notes };
    },
    brunoApply: async (id, collectionId, pick) => {
      if (!brunoFresh || brunoFresh.workspaceId !== id || brunoFresh.collectionId !== collectionId) throw new Error('Check the Bruno folder again first');
      const { fresh } = brunoFresh;
      let w = ws.load(id);
      const col = brunoCollection(w, String(collectionId));
      const list = (x: unknown) => (Array.isArray(x) ? x.map(String) : []);
      const out = brunosync.brunoApply(w.items, col, fresh, { add: list(pick?.add), update: list(pick?.update), remove: list(pick?.remove) });
      const links: Record<string, string> = { ...(col.bruno!.environments ?? {}) };
      if (pick?.environments === true) {
        const mine = brunoEnvironments(w, col, fresh);
        for (const e of brunosync.newVariables(mine, fresh.environments).save) {
          const real = w.environments.find((x) => x.id === e.id);
          let name = real?.name ?? e.name;
          if (!real && w.environments.some((x) => x.name.toLowerCase() === name.toLowerCase())) name = `${col.name} · ${name}`;
          w = ws.saveEnvironment(id, { ...e, name });
          if (!real) links[e.name] = e.id;
        }
      }
      if (out.remove.length) ws.deleteItems(id, out.remove);
      const head = out.save.find((i) => i.id === col.id) ?? col;
      w = ws.saveItems(id, [{ ...head, bruno: { ...head.bruno!, environments: links } }, ...out.save.filter((i) => i.id !== col.id)]);
      brunoFresh = null;
      if (w.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
      return { workspace: w, added: out.added, updated: out.updated, removed: out.removed };
    },
    brunoUnlink: async (id, collectionId) => {
      const w = ws.load(id);
      const col = brunoCollection(w, String(collectionId));
      const ids = under(w.items, col.id);
      return ws.saveItems(id, w.items.filter((i) => ids.has(i.id) && i.bruno).map(({ bruno: _b, ...i }) => i as TreeItem));
    },
    migratePostman: async (id, token, pick) => {
      if (!postmanExport || postmanExport.token !== token) throw new Error('Choose the Postman export again');
      const { found } = postmanExport;
      const c = new Set((pick?.collections ?? []).map(String));
      const e = new Set((pick?.environments ?? []).map(String));
      const picked: postman.PostmanFound = { collections: found.collections.filter((_, i) => c.has(String(i))), environments: found.environments.filter((_, i) => e.has(String(i))), globals: pick?.globals ? found.globals : [], skipped: found.skipped };
      if (!picked.collections.length && !picked.environments.length && !picked.globals.length) throw new Error('Choose at least one collection or environment');
      postmanExport = null;
      return applyPostman(id, picked);
    },
    postmanWorkspaces: (key) => postmanApi.workspaces(String(key ?? '')),
    postmanContents: (key, ids) => postmanApi.contents(String(key ?? ''), (Array.isArray(ids) ? ids : []).map(String).filter(Boolean)),
    migratePostmanApi: async (id, key, ids, pick) => {
      const list = (Array.isArray(ids) ? ids : []).map(String).filter(Boolean);
      if (!list.length) throw new Error('Choose at least one Postman workspace');
      const p = { collections: (pick?.collections ?? []).map(String), environments: (pick?.environments ?? []).map(String), globals: !!pick?.globals };
      if (!p.collections.length && !p.environments.length && !p.globals) throw new Error('Choose at least one collection or environment');
      const found = await postmanApi.pull(String(key ?? ''), list, p, (pr) => send('app:postman', pr));
      if (!found.collections.length && !found.environments.length && !found.globals.length) throw new Error(`Nothing could be read from Postman${found.skipped.length ? ` (${found.skipped.length} could not be read)` : ''}`);
      return applyPostman(id, found);
    },
    exportWorkspace: async (id, options) => {
      const w = ws.load(id);
      const postmanFormat = options?.format === 'postman';
      const values = options?.values === true;
      const secrets = values && options?.secrets === true;
      const value = (v: { value: string; secret: boolean }) => (values && (!v.secret || secrets) ? v.value : '');
      const fmt = postmanFormat ? 'postman' : 'dialcatz';
      const stamp = new Date().toISOString().slice(0, 10);
      const safe = (n: string) => n.replace(/[^\w.-]+/g, '-').slice(0, 80) || 'untitled';
      const r = await saveDialog(win, { defaultPath: join(app.getPath('downloads'), `${safe(w.name)}-${stamp}.${fmt}_export.zip`), filters: [{ name: 'Workspace export', extensions: ['zip'] }] });
      if (r.canceled || !r.filePath) return false;
      const dir = mkdtempSync(join(tmpdir(), 'dialcatz-export-'));
      try {
        // Postman's data-export layout: collections/, environments/, and the globals beside them.
        mkdirSync(join(dir, 'collections'));
        mkdirSync(join(dir, 'environments'));
        const used = new Set<string>();
        const unique = (folder: string, name: string, ext: string) => {
          let f = `${safe(name)}.${ext}`;
          for (let n = 2; used.has(`${folder}/${f}`); n++) f = `${safe(name)}-${n}.${ext}`;
          used.add(`${folder}/${f}`);
          return join(dir, folder, f);
        };
        const cols = w.items.filter((i) => i.kind === 'collection');
        for (const c of cols) writeFileSync(unique('collections', c.name, `${fmt}_collection.json`), JSON.stringify(postmanFormat ? toPostman(w.items, c.id) : exportCollection(w.items, c.id), null, 2));
        for (const e of w.environments) {
          const data = postmanFormat
            ? { id: e.id, name: e.name, values: e.variables.map((v) => ({ key: v.key, value: value(v), type: v.secret ? 'secret' : 'default', enabled: v.enabled })), _postman_variable_scope: 'environment', _postman_exported_at: new Date().toISOString(), _postman_exported_using: `DialCatz/${app.getVersion()}` }
            : { dialcatz: 1, kind: 'environment', exportedBy: `DialCatz ${app.getVersion()}`, environment: { name: e.name, variables: e.variables.map((v) => ({ key: v.key, value: value(v), enabled: v.enabled, secret: v.secret })) } };
          writeFileSync(unique('environments', e.name, `${fmt}_environment.json`), JSON.stringify(data, null, 2));
        }
        if (w.globals.length) {
          const g = postmanFormat
            ? { name: 'Globals', values: w.globals.map((v) => ({ key: v.key, value: value(v), type: v.secret ? 'secret' : 'default', enabled: v.enabled })), _postman_variable_scope: 'globals' }
            : { dialcatz: 1, kind: 'globals', exportedBy: `DialCatz ${app.getVersion()}`, variables: w.globals.map((v) => ({ key: v.key, value: value(v), enabled: v.enabled, secret: v.secret })) };
          writeFileSync(join(dir, `globals.${fmt}_globals.json`), JSON.stringify(g, null, 2));
        }
        rmSync(r.filePath, { force: true });
        await postman.zipFolder(dir, r.filePath);
        chmodSync(r.filePath, 0o600);
        return { collections: cols.length, environments: w.environments.length };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    exportEnvironment: async (id, envId, options) => {
      const w = ws.load(id);
      const env = w.environments.find((e) => e.id === envId);
      if (!env) throw new Error('That environment does not exist any more');
      const values = options?.values === true;
      const secrets = values && options?.secrets === true;
      const value = (v: { value: string; secret: boolean }) => (values && (!v.secret || secrets) ? v.value : '');
      // Secrets keep their kind, without a value unless asked. DialCatz's own format by default; Postman's on request.
      const postmanFormat = options?.format === 'postman';
      const data = postmanFormat
        ? {
            id: env.id,
            name: env.name,
            values: env.variables.map((v) => ({ key: v.key, value: value(v), type: v.secret ? 'secret' : 'default', enabled: v.enabled })),
            _postman_variable_scope: 'environment',
            _postman_exported_at: new Date().toISOString(),
            _postman_exported_using: `DialCatz/${app.getVersion()}`,
          }
        : { dialcatz: 1, kind: 'environment', exportedBy: `DialCatz ${app.getVersion()}`, environment: { name: env.name, variables: env.variables.map((v) => ({ key: v.key, value: value(v), enabled: v.enabled, secret: v.secret })) } };
      const file = `${env.name.replace(/[^\w.-]+/g, '-')}.${postmanFormat ? 'postman' : 'dialcatz'}_environment.json`;
      const r = await saveDialog(win, { defaultPath: join(app.getPath('downloads'), file), filters: [{ name: 'Environment', extensions: ['json'] }] });
      if (r.canceled || !r.filePath) return false;
      writeFileSync(r.filePath, JSON.stringify(data, null, 2), { mode: 0o600 });
      return true;
    },
    importEnvironments: async (id) => {
      const r = await openDialog(win, { title: 'Choose environment files (Postman or DialCatz), or a Postman export', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Environment', extensions: ['json', 'zip'] }] });
      if (r.canceled || !r.filePaths.length) return null;
      const found = await postman.read(r.filePaths);
      if (!found.environments.length) throw new Error(`No environments in there${found.collections.length ? ' (collections are imported with Import…)' : ''}`);
      let w = ws.load(id);
      const taken = new Set(w.environments.map((e) => e.name.toLowerCase()));
      const names: string[] = [];
      for (const e of found.environments) {
        // Same name as one here: "Staging 2", "Staging 3" …
        let name = e.name;
        for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${e.name} ${n}`;
        taken.add(name.toLowerCase());
        w = ws.saveEnvironment(id, { ...e, name });
        names.push(name);
      }
      if (w.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
      return { workspace: w, names, skipped: found.skipped.map(shortSkip) };
    },
    ciPlan: async (id, collectionId) => {
      const w = ws.load(id);
      return ci.plan(w, String(collectionId), w.folder ? await git.rootOf(w.folder) : null);
    },
    ciSave: async (id, collectionId, setup, o) => {
      const w = ws.load(id);
      const c = ci.collectionOf(w, String(collectionId));
      let root: string | null;
      if (w.folder) {
        root = await git.rootOf(w.folder);
        if (!root) throw new Error('This workspace folder is not in a Git repository yet. Start Git for it in the Git section, or copy the text instead.');
      } else {
        const left = ciLiterals(w.items, c.id);
        if (left.length && o?.literals !== true) throw new Error(`${left.slice(0, 3).join(', ')}${left.length > 3 ? ` and ${left.length - 3} more` : ''}: credentials are written out there. Put them in {{variables}} first, so they stay out of the repository.`);
        // Replacing after the question: the same repository, without picking it again.
        const again = o?.overwrite === true && ciPicked?.collection === c.id ? ciPicked.root : null;
        if (again) root = again;
        else {
          const r = await openDialog(win, { title: 'Choose the project (a Git repository) the workflow goes into', properties: ['openDirectory'] });
          if (r.canceled || !r.filePaths[0]) return null;
          root = await git.rootOf(r.filePaths[0]);
          if (!root) throw new Error('That folder is not in a Git repository');
        }
        ciPicked = { collection: c.id, root };
      }
      return ci.save(w, c.id, root, setup, o?.overwrite === true);
    },
    exportCollection: async (id, collectionId, format) => {
      const w = ws.load(id);
      if (format === 'openapi') {
        // #95: the start of a contract. The URL's leading {{variable}} becomes the server, from the collection's environment.
        const col = w.items.find((i) => i.id === collectionId && i.kind === 'collection');
        if (!col) throw new Error('That collection is gone');
        const envId = col.environmentId === undefined ? w.activeEnvironmentId : col.environmentId;
        const vars = new Map((w.environments.find((e) => e.id === envId)?.variables ?? []).filter((v) => v.enabled && !v.secret).map((v) => [v.key.trim(), v.value]));
        const out = toOpenApi(w.items, collectionId, vars);
        const name = col.name.replace(/[^\w.-]+/g, '-');
        const r = await saveDialog(win, { defaultPath: join(app.getPath('downloads'), `${name}.openapi.yaml`), filters: [{ name: 'OpenAPI (YAML)', extensions: ['yaml', 'yml'] }] });
        if (r.canceled || !r.filePath) return false;
        writeFileSync(r.filePath, toYaml(out.doc, { lineWidth: 0 }));
        return true;
      }
      const postmanFormat = format === 'postman';
      const data = postmanFormat ? toPostman(w.items, collectionId) : exportCollection(w.items, collectionId);
      const name = (w.items.find((i) => i.id === collectionId)?.name ?? 'collection').replace(/[^\w.-]+/g, '-');
      const r = await saveDialog(win, { defaultPath: join(app.getPath('downloads'), `${name}.${postmanFormat ? 'postman' : 'dialcatz'}_collection.json`), filters: [{ name: postmanFormat ? 'Postman collection' : 'DialCatz collection', extensions: ['json'] }] });
      if (r.canceled || !r.filePath) return false;
      writeFileSync(r.filePath, JSON.stringify(data, null, 2));
      return true;
    },

    // The window sends the wire form it built (variables resolved); its shape is checked here.
    send: async (wire, token, options) => {
      const w: WireRequest = {
        method: String(wire.method).toUpperCase().slice(0, 20),
        url: String(wire.url),
        headers: (Array.isArray(wire.headers) ? wire.headers : []).map(([k, v]) => [String(k), String(v)] as [string, string]).filter(([k]) => /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k)),
        body: wire.body === undefined ? undefined : String(wire.body),
        multipart: Array.isArray(wire.multipart) ? wire.multipart.map((p) => (p.file !== undefined ? { name: String(p.name), file: String(p.file) } : { name: String(p.name), value: String(p.value ?? '') })) : undefined,
        bodyFile: wire.bodyFile === undefined ? undefined : String(wire.bodyFile),
      };
      // A live SSE answer's events go to the window (request tabs ask for it with stream: true).
      return http.send(w, token, { ...settings().requests, ...(options ?? {}) }, (e) => send('app:sse', e));
    },
    aiModels: (provider) => ai.models(provider),
    aiTest: () => ai.test(),
    aiAsk: (prompt, history, context, token) => ai.ask(String(prompt), Array.isArray(history) ? history : [], context, String(token)),
    aiExplain: (wire, response, token) => ai.explain(wire, response, String(token)),
    aiTests: (wire, response, current, token) => ai.tests(wire, response, String(current ?? ''), String(token)),
    aiBody: (request, instruction, token) => ai.body(request, String(instruction), String(token)),
    aiCancel: async (token) => ai.cancel(String(token)),
    pickDataFile: async () => {
      const r = await openDialog(win, { title: 'Choose a data file for the runner', properties: ['openFile'], filters: [{ name: 'CSV or JSON', extensions: ['csv', 'tsv', 'txt', 'json'] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      return datafile.read(r.filePaths[0]);
    },
    saveText: async (name, text) => {
      const clean = String(name ?? 'results.txt').replace(/[^\w.-]+/g, '-');
      const ext = clean.split('.').pop() ?? 'txt';
      const r = await saveDialog(win, { defaultPath: join(app.getPath('downloads'), clean), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
      if (r.canceled || !r.filePath) return false;
      writeFileSync(r.filePath, String(text ?? ''));
      return true;
    },
    pickFile: async (title) => {
      const r = await openDialog(win, { title, properties: ['openFile'] });
      if (r.canceled || !r.filePaths[0]) return null;
      http.allowFile(r.filePaths[0]);
      return r.filePaths[0];
    },
    cancel: async (token) => {
      http.cancel(token);
      grpcClient.cancel(String(token));
    },
    grpcDescribe: async (url, o) => grpcClient.describe(String(url), { protoFiles: protoList(o?.protoFiles), insecure: o?.insecure === true || settings().requests.insecure, metadata: (Array.isArray(o?.metadata) ? o.metadata : []).map(([k, v]) => [String(k), String(v)] as [string, string]), timeoutMs: settings().requests.timeoutMs }),
    grpcPickProto: async () => {
      const r = await openDialog(win, { title: 'Choose the .proto files of the service', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Protocol Buffers', extensions: ['proto'] }] });
      if (r.canceled || !r.filePaths.length) return null;
      return r.filePaths;
    },
    grpcCall: async (req, token) => {
      const started = performance.now();
      const metadata = (Array.isArray(req?.metadata) ? req.metadata : []).map(([k, v]) => [String(k), String(v)] as [string, string]);
      const sent = { method: 'GRPC', url: `${String(req.url)}/${String(req.service)}/${String(req.method)}`, headers: metadata, body: String(req.message ?? '') };
      try {
        const r = await grpcClient.call({ url: String(req.url), service: String(req.service), method: String(req.method), message: String(req.message ?? ''), metadata, protoFiles: protoList(req.protoFiles), insecure: req.insecure === true || settings().requests.insecure, timeoutMs: settings().requests.timeoutMs, token: String(token) });
        const body = r.messages.length === 1 ? JSON.stringify(r.messages[0], null, 2) : r.messages.length ? JSON.stringify(r.messages, null, 2) : '';
        const name = grpcClient.CODES[r.code] ?? `CODE_${r.code}`;
        return {
          response: {
            ok: r.code === 0,
            status: grpcClient.HTTP_OF[r.code] ?? 500,
            statusText: r.code === 0 ? 'OK' : `${name}${r.details ? `: ${r.details}` : ''}`,
            headers: r.headers,
            body,
            binary: false,
            contentType: 'application/json',
            size: Buffer.byteLength(body),
            timings: { total: Math.round(performance.now() - started), ttfb: Math.round(r.ttfb) },
            url: String(req.url),
            redirected: false,
            truncated: false,
            grpc: { code: r.code, name, details: r.details, messages: r.messages.length },
          },
          sent,
        };
      } catch (e) {
        return { error: (e as Error).message, sent };
      }
    },
    wsConnect: async (token, url, headers, protocols, options) => sockets.connect(String(token), String(url), (Array.isArray(headers) ? headers : []).map(([k, v]) => [String(k), String(v)] as [string, string]), (Array.isArray(protocols) ? protocols : []).map(String), { socketIo: options?.socketIo === true, pusher: options?.pusher === true, insecure: settings().requests.insecure === true }),
    wsSend: async (token, data, event, channel) => sockets.send(String(token), String(data), event === undefined ? undefined : String(event), channel === undefined ? undefined : String(channel)),
    wsPusherChannel: async (token, action, channel, o) => sockets.pusherChannel(String(token), action === 'unsubscribe' ? 'unsubscribe' : 'subscribe', String(channel), { secret: o?.secret ? String(o.secret) : undefined, userId: o?.userId ? String(o.userId) : undefined }),
    oauthStatus: async (c) => oauth.status(oauthSettings(c)),
    oauthToken: async (c, o) => {
      const cfg = oauthSettings(c);
      const t = await oauth.token(cfg, { interactive: o?.interactive === true, fresh: o?.fresh === true, insecure: o?.insecure === true || settings().requests.insecure === true });
      return { token: t.accessToken, status: oauth.status(cfg) };
    },
    oauthClear: async (c) => oauth.clear(oauthSettings(c)),
    oauthCancel: async () => oauth.cancel(),
    clientCerts: async () => clientCerts.list(),
    clientCertSave: async (c) => clientCerts.save({ id: typeof c?.id === 'string' ? c.id : undefined, host: String(c?.host ?? ''), kind: c?.kind === 'pfx' ? 'pfx' : 'pem', certFile: String(c?.certFile ?? ''), keyFile: String(c?.keyFile ?? ''), pfxFile: String(c?.pfxFile ?? ''), ...(typeof c?.passphrase === 'string' ? { passphrase: c.passphrase.slice(0, 2000) } : {}) }),
    clientCertRemove: async (id) => clientCerts.remove(String(id)),
    clientCertPick: async (what) => {
      const f = what === 'pfx' ? { title: 'Choose the PKCS#12 file (.p12 / .pfx)', filters: [{ name: 'PKCS#12', extensions: ['p12', 'pfx'] }, { name: 'All files', extensions: ['*'] }] } : what === 'key' ? { title: 'Choose the private key (PEM)', filters: [{ name: 'Keys', extensions: ['key', 'pem'] }, { name: 'All files', extensions: ['*'] }] } : { title: 'Choose the certificate (PEM)', filters: [{ name: 'Certificates', extensions: ['crt', 'cer', 'pem'] }, { name: 'All files', extensions: ['*'] }] };
      const r = await openDialog(win, { ...f, properties: ['openFile'] });
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
    },
    oauthDiscover: async (issuer, o) => oauth.discover(String(issuer).slice(0, 2000), { insecure: o?.insecure === true || settings().requests.insecure === true }),
    wsClose: async (token) => sockets.close(String(token)),
    saveResponse: async (token, suggestedName) => {
      const body = http.lastBody(token);
      if (!body) return false;
      const r = await saveDialog(win, { defaultPath: join(app.getPath('downloads'), suggestedName.replace(/[/\\]/g, '-')) });
      if (r.canceled || !r.filePath) return false;
      writeFileSync(r.filePath, body);
      return true;
    },

    history: async () => store.extra<HistoryEntry[]>(HISTORY) ?? [],
    addHistory: async (entry) => {
      const list = store.extra<HistoryEntry[]>(HISTORY) ?? [];
      store.setExtra(HISTORY, [{ ...entry, id: entry.id || uid('h_') }, ...list].slice(0, HISTORY_MAX));
    },
    clearHistory: async () => store.setExtra(HISTORY, []),

    servers: async () => srv.servers(),
    probeServer: (url) => srv.probe(url),
    connectWithToken: async (url, token) => {
      const c = await srv.connectWithToken(url, token);
      void srv.syncAll().then(() => (live.refresh(), send('app:workspaces', null)));
      return c;
    },
    connectWithCode: async (url, code, device) => {
      const c = await srv.connectWithCode(url, code, device);
      pendingConnect = null;
      void srv.syncAll().then(() => (live.refresh(), send('app:workspaces', null)));
      return c;
    },
    refreshServer: (id) => srv.refresh(id),
    disconnectServer: async (id) => {
      await srv.disconnect(id);
      live.refresh();
    },
    subscribeWorkspace: async (serverId, wsId, on) => {
      const c = srv.subscribe(serverId, wsId, on);
      void srv.syncAll().then(() => (live.refresh(), send('app:workspaces', null)));
      return c;
    },
    setPresence: async (id, itemId) => live.setPresence(String(id), itemId === null ? null : String(itemId)),
    presence: async (id) => live.presenceOf(String(id)),
    syncWorkspace: (id) => srv.sync(id),
    resolveConflict: (id, itemId, keep) => srv.resolveConflict(String(id), String(itemId), keep === 'mine' ? 'mine' : 'theirs'),

    openUrl: async (url) => {
      // app:licenses — the third-party licences shipped inside the app (Catzoid #66), readable offline
      if (url === 'app:licenses') await shell.openPath(app.isPackaged ? join(process.resourcesPath, 'third-party-licenses.txt') : join(app.getAppPath(), 'resources', 'third-party-licenses.txt'));
      // Web links open in the browser chosen in Settings (shared with the Catzoid apps), else the system default.
      else if (/^https?:\/\//i.test(url)) await openWeb(url, settings().browser);
    },
    copyText: async (text) => clipboard.writeText(text),
    hostName: () => deviceName(),

    updateState: async () => updates.current(),
    updateCheck: () => updates.check(true),
    updateNotes: () => updates.refreshNotes(),
    updateDownload: () => updates.download(),
    updateCancel: async () => updates.cancelDownload(),
    updateInstall: async (when) => updates.install(when === 'quit' ? 'quit' : 'now'),
    updateSkip: async (version) => updates.skip(String(version)),
    updatePrefs: async () => updates.prefs(),
    setUpdatePrefs: async (patch) => updates.setPrefs(patch ?? {}),
    ratingSend: (rating, text) => reviews.send(Number(rating), typeof text === 'string' ? text : null),
    ratingRefresh: () => reviews.refresh(),
    heardSources: () => heardfrom.sources(),
    heardSiblings: async () => [devcatz.installed() && 'devcatz', dbcatz.installed() && 'dbcatz', docatz.installed() && 'docatz'].filter((x): x is string => !!x),
    heardPreview: async (source, detail) => JSON.stringify(heardfrom.body(String(source ?? ''), typeof detail === 'string' && detail.trim() ? detail.trim() : null), null, 2),
    heardSend: (source, detail) => heardfrom.send(String(source ?? ''), typeof detail === 'string' ? detail : null),
    setCloseGuard: async (text) => void (closeGuard = typeof text === 'string' && text ? text.slice(0, 200) : null),
    uninstallPlan: async () => uninstall.plan(),
    uninstall: (removeShared) => uninstall.run(removeShared === true),
    reportPreview: async (draft) => reports.preview(draft),
    reportSend: (draft) => reports.send(draft),
    captureWindow: async () => (win && !win.isDestroyed() ? (await win.webContents.capturePage()).toPNG().toString('base64') : ''),
    reportError: (message, stack) => reports.error(String(message ?? ''), String(stack ?? ''), 'renderer'),
    reportPrefs: async () => reports.prefs(),
    setReportPrefs: async (patch) => reports.setPrefs(patch ?? {}),

    mcatzpActivity: async () => mcatzp.activity.list(),
    mcatzpClearActivity: async () => mcatzp.activity.clear(),
    mcatzpRevoke: (name) => mcatzp.revoke(String(name)),
    mcatzpSetup: async (askSite) => {
      if (askSite !== false) void checkMcatzpUpdate();
      return mcatzpSetup.setupState(askSite !== false);
    },
    mcatzpUpdate: async () => mcatzpUpdate,
    mcatzpInstall: async () => {
      if (mcatzpInstalling) throw new Error('MCatzP is being installed');
      mcatzpInstalling = new AbortController();
      const report = (p: Parameters<Parameters<typeof mcatzpSetup.install>[0]>[0] | null) => send('app:mcatzpInstalling', p);
      let movedAside = false;
      try {
        report({ phase: 'download', received: 0, total: 0 });
        movedAside = await mcatzpSetup.install(report, mcatzpInstalling.signal);
      } catch (e) {
        // Cancel is an answer, not a failure.
        if (!mcatzpInstalling?.signal.aborted) throw e;
      } finally {
        mcatzpInstalling = null;
        report(null);
      }
      void checkMcatzpUpdate();
      return { ...(await mcatzpSetup.setupState()), movedAside };
    },
    mcatzpUninstall: async () => {
      if (mcatzpInstalling) throw new Error('MCatzP is being installed');
      // The channel closes first: assistants connected now lose it rather than finding a missing program.
      if (settings().mcatzp.on) {
        setSettings({ mcatzp: { on: false } });
        await mcatzp.set(false);
        send('app:settings', settings());
      }
      const r = await mcatzpSetup.uninstall();
      mcatzpUpdate = null;
      send('app:mcatzpUpdate', null);
      return r;
    },
    mcatzpInstallCancel: async () => mcatzpInstalling?.abort(),
    mcatzpApprovals: () => mcatzpSetup.approvals(),
    mcatzpTargets: () => mcatzpSetup.targets(),
    mcatzpAddToClient: async (id) => {
      await mcatzpSetup.addToClient(mcatzpClient(id));
      return mcatzpSetup.targets();
    },
    mcatzpRemoveFromClient: async (id) => {
      await mcatzpSetup.removeFromClient(mcatzpClient(id));
      return mcatzpSetup.targets();
    },
    mcatzpPending: async () => mcatzp.pending(),
    mcatzpAnswer: async (id, answer, typed) => mcatzp.answer(String(id), answer === 'once' || answer === 'session' ? answer : 'deny', typeof typed === 'string' ? typed : undefined),
    mcatzpWindowReply: async (id, data) => {
      windowReads.get(String(id))?.(data);
      windowReads.delete(String(id));
    },
  };
}

/** The Git section's repositories (folder workspaces' and the user's own). */
let gitState: ReturnType<GitRepos['state']> | null = null;
let gitTimer: ReturnType<typeof setTimeout> | null = null;
const repos = new GitRepos({
  workspaceFolders: () => ws.list().filter((w) => w.folder).map((w) => ({ id: w.id, name: w.name, folder: w.folder! })),
  // Many changes in a row (clone progress): one message per 150 ms at most.
  changed: () => {
    gitTimer ??= setTimeout(() => {
      gitTimer = null;
      const st = repos.state();
      if (JSON.stringify(st) !== JSON.stringify(gitState)) send('app:git', st);
      gitState = st;
    }, 150);
  },
  openFile: async (path) => {
    const err = await shell.openPath(path);
    if (err) throw new Error(err);
  },
});

/** The Postman export read last, until the user has picked what to bring over. */
/** Bruno collections read last, to import; and the one compared last, to update. */
let brunoFound: { token: string; list: bruno.BrunoCollection[] } | null = null;
let brunoFresh: { workspaceId: string; collectionId: string; fresh: bruno.BrunoCollection } | null = null;
function brunoCollection(w: Workspace, id: string): TreeItem {
  const c = w.items.find((i) => i.id === id && i.kind === 'collection');
  if (!c) throw new Error('That collection is gone');
  if (!c.bruno) throw new Error(`${c.name} was not imported from Bruno on this computer`);
  return c;
}
/** The workspace's environments under the names Bruno has for them (one may have been renamed here). */
const brunoEnvironments = (w: Workspace, col: TreeItem, fresh: bruno.BrunoCollection) =>
  fresh.environments.flatMap((f) => {
    const e = w.environments.find((x) => x.id === col.bruno!.environments?.[f.name]);
    return e ? [{ ...e, name: f.name }] : [];
  });
let postmanExport: { token: string; found: postman.PostmanFound } | null = null;
/** A folder workspace's folder (Git works on it), or a plain error for other workspaces. */
function folderOf(id: string): string {
  const f = ws.load(id).folder;
  if (!f) throw new Error('Git works on folder workspaces: move this workspace to a folder first');
  return f;
}

/** Keeps what an export held until the user has picked (only the last one read), and lists it to pick from. */
function keepExport(found: postman.PostmanFound): PostmanChoice {
  postmanExport = { token: uid('px_'), found };
  return {
    token: postmanExport.token,
    groups: [{ name: 'Export', collections: found.collections.map((c, i) => ({ id: String(i), name: c.root.name, requests: c.items.filter((x) => x.kind === 'request').length })), environments: found.environments.map((e, i) => ({ id: String(i), name: e.name })) }],
    globals: found.globals.length > 0,
    skipped: found.skipped.map(shortSkip),
  };
}
/** An environment or globals file (DialCatz's or Postman's), not a collection. */
function isVariablesFile(text: string): boolean {
  try {
    const d = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
    return (d.dialcatz === 1 && (d.kind === 'environment' || d.kind === 'globals')) || (Array.isArray(d.values) && typeof d._postman_variable_scope === 'string');
  } catch {
    return false;
  }
}

/** A skipped file without the temporary unzip folder in front. */
const shortSkip = (f: string) => f.replace(/^.*dialcatz-postman-[^\\/]+[\\/]/, '');

/**
 * An imported collection of routes into the workspace: merged into the one an earlier import made (same `origin`, or
 * — imports from before origins were kept — no origin, the same name and the same environment), else added as new.
 */
function placeRoutes(id: string, w: Workspace, r0: { root: TreeItem; items: TreeItem[] }, origin: string, envName: string, into?: string): { w: Workspace; collectionId: string; requests: number; merged: boolean; gone: number } {
  // Each request remembers what the routes made, so a later spec check can tell the user's edits apart (#92).
  const r = { root: r0.root, items: withBase(r0.items) };
  const envId = w.environments.find((e) => e.name === envName)?.id;
  const fromHere = w.items.filter((i) => i.kind === 'collection' && (i.origin === origin || (!i.origin && i.name === r.root.name && !!envId && i.environmentId === envId)));
  // `into`: the collection the user picked, 'all' (every one imported from here) or 'new'; none: the first from here.
  const picked = into && into !== 'new' && into !== 'all' ? w.items.filter((i) => i.kind === 'collection' && i.id === into) : [];
  const targets = into === 'new' ? [] : into === 'all' ? fromHere : picked.length ? picked : fromHere.slice(0, 1);
  if (!targets.length) {
    r.root.sort = w.items.filter((i) => i.kind === 'collection').length;
    r.root.origin = origin;
    return { w: ws.saveItems(id, [r.root, ...r.items]), collectionId: r.root.id, requests: r.items.filter((i) => i.kind === 'request').length, merged: false, gone: 0 };
  }
  let requests = 0;
  let gone = 0;
  for (const existing of targets) {
    const items = ownVariable(w, existing, r.items);
    const m = mergeRoutes(w.items, existing, { root: r.root, items });
    w = ws.saveItems(id, [...(existing.origin === origin ? [] : [{ ...existing, origin }]), ...m.save]);
    requests += m.added;
    gone += m.gone;
  }
  return { w, collectionId: targets[0].id, requests, merged: true, gone };
}

/** New requests use the variable the collection's own requests use ({{baseUrl}}, or {{<service>Url}} from "All"). */
function ownVariable(w: Workspace, collection: TreeItem, items: TreeItem[]): TreeItem[] {
  const ids = under(w.items, collection.id);
  const own = w.items.find((i) => i.kind === 'request' && i.request && ids.has(i.id))?.request?.url.match(/^\{\{[^}]+\}\}/)?.[0];
  if (!own || own === '{{baseUrl}}') return items;
  return items.map((i) => (i.request ? { ...i, request: { ...i.request, url: i.request.url.replace(/^\{\{[^}]+\}\}/, own) }, ...(i.specBase ? { specBase: { ...i.specBase, url: i.specBase.url.replace(/^\{\{[^}]+\}\}/, own) } } : {}) } : i));
}

/** .proto paths from the window: absolute .proto files that exist on this computer (#98). */
function protoList(x: unknown): string[] | undefined {
  const list = (Array.isArray(x) ? x : []).map(String).filter((p) => isAbsolute(p) && /\.proto$/i.test(p) && existsSync(p));
  return list.length ? list : undefined;
}

// ---------------------------------------------------------------- a mock's environment (#94)

const MOCK_ENV_BEFORE = 'mockEnvBefore';
interface MockEnvBefore {
  /** The collection picked its own environment (else the workspace's active one was switched). */
  pinned: boolean;
  envId: string | null;
}

/** Puts back the environment "Send requests here" replaced; the workspace as it is when there is nothing to put back. */
function restoreMockEnv(id: string, collectionId: string): Workspace {
  const before = store.extra<Record<string, MockEnvBefore>>(MOCK_ENV_BEFORE) ?? {};
  const key = `${id}:${collectionId}`;
  const b = before[key];
  const w = ws.load(id);
  if (!b) return w;
  delete before[key];
  store.setExtra(MOCK_ENV_BEFORE, before);
  const col = w.items.find((i) => i.id === collectionId && i.kind === 'collection');
  if (b.pinned) {
    if (!col) return w;
    const next = ws.saveItems(id, [{ ...col, environmentId: b.envId }]);
    if (next.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
    return next;
  }
  return ws.setActiveEnvironment(id, b.envId);
}

// ---------------------------------------------------------------- mocks of a DevCatz site's spec (#94)

/** A spec path inside a site, as DevCatz sends it: relative, forward slashes, a JSON or YAML file. */
const SPEC_PATH = /^(?!\/)[\w@.\- /]{1,400}\.(json|ya?ml)$/i;

/** The site and the absolute spec file for a DevCatz link; refuses anything outside the site's folder. */
function siteSpecFile(siteId: string, spec: string): { site: DevCatzSite; file: string } {
  if (!SPEC_PATH.test(spec) || spec.split('/').includes('..')) throw new Error('That is not a spec file of the site');
  const site = devcatz.site(siteId);
  const root = resolvePath(site.path);
  const file = resolvePath(root, ...spec.split('/'));
  const rel = relativePath(root, file);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('That is not a spec file of the site');
  if (!existsSync(file)) throw new Error(`${spec} is not in ${site.name} any more`);
  return { site, file };
}

/** What bridge.json says a mock belongs to: its DevCatz site + spec file, and its DoCatz project + service. */
async function mockMeta(col: TreeItem): Promise<{ siteId?: string; specFile?: string; docatz?: { project: string; service: string; specFile?: string } }> {
  const site = await siteSpecOf(col);
  const l = dklink.linkOf(col);
  const p = l ? await dklink.projectOf(l) : null;
  const svc = p && l ? dklink.serviceOf(p, l.service) : '';
  const file = p ? (docatz.specFileOf(p, svc) ?? l?.specFile) : undefined;
  return { ...(site ?? {}), ...(p ? { docatz: { project: p.name, service: svc, ...(file ? { specFile: file } : {}) } } : {}) };
}

/** The DevCatz site and spec file a collection is paired with, for bridge.json (DevCatz matches mocks on them). */
async function siteSpecOf(col: TreeItem): Promise<{ siteId: string; specFile: string } | null> {
  const l = dclink.linkOf(col);
  if (l) {
    const site = await dclink.siteOf(l);
    const specFile = site ? (dclink.specFileOf(site, l.app) ?? l.specFile) : undefined;
    if (site && specFile) return { siteId: site.id, specFile };
  }
  // Following a spec file that sits inside a site, without a link.
  if (col.spec?.kind !== 'file') return null;
  const file = resolvePath(col.spec.path);
  for (const s of devcatz.sites()) {
    const rel = relativePath(resolvePath(s.path), file);
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return { siteId: s.id, specFile: rel.split(pathSep).join('/') };
  }
  return null;
}

// ---------------------------------------------------------------- a collection follows its spec (#92)

/** The files the last project-folder scan found (specImportFile reads only these). */
let scanned = new Set<string>();

/** The spec each review read, so Apply takes exactly what the review showed. */
const specCache = new Map<string, { fresh: Fresh; hash?: string }>();
/** URL specs read for specStale: not fetched again within a minute (focus can come often). */
const specSeen = new Map<string, { at: number; hash: string }>();

function specCollection(id: string, collectionId: string): { w: Workspace; col: TreeItem } {
  const w = ws.load(id);
  const col = w.items.find((i) => i.id === collectionId && i.kind === 'collection');
  if (!col) throw new Error('That collection is gone');
  return { w, col };
}

async function specCheck(id: string, collectionId: string): Promise<SpecReview> {
  const { w, col } = specCollection(id, collectionId);
  const got = await freshFor(col);
  const fresh = { root: got.fresh.root, items: ownVariable(w, col, got.fresh.items) };
  specCache.set(`${id}:${collectionId}`, { fresh, hash: got.hash });
  if (col.spec && got.hash) specSeen.set(col.spec.path, { at: Date.now(), hash: got.hash });
  return { collectionId, source: got.source, ...specDiff(w.items, col, fresh) };
}

function specApplyNow(id: string, collectionId: string, pick: SpecPick) {
  const key = `${id}:${collectionId}`;
  const read = specCache.get(key);
  if (!read) throw new Error('Check the spec again first');
  const { w, col } = specCollection(id, collectionId);
  const list = (x: unknown) => (Array.isArray(x) ? x.map(String) : []);
  const out = specApply(w.items, col, read.fresh, { add: list(pick?.add), update: list(pick?.update), remove: list(pick?.remove) });
  if (out.remove.length) ws.deleteItems(id, out.remove);
  // The collection has now taken this version in: no "spec changed" until the document changes again.
  const next = ws.saveItems(id, [...(col.spec && read.hash ? [{ ...col, spec: { ...col.spec, hash: read.hash } }] : []), ...out.save]);
  specCache.delete(key);
  if (next.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
  return { workspace: next, added: out.added, updated: out.updated, removed: out.removed };
}

/** Collections whose spec file or URL changed since they last took it in (DevCatz / DoCatz routes: only on request). */
async function specStale(id: string): Promise<string[]> {
  const cols = ws.load(id).items.filter((i) => i.kind === 'collection' && i.spec);
  const stale = await Promise.all(
    cols.map(async (c) => {
      const link = c.spec!;
      try {
        let hash: string;
        if (link.kind === 'file') {
          if (!existsSync(link.path)) return null;
          hash = hashText(readFileSync(link.path, 'utf8'));
        } else {
          const seen = specSeen.get(link.path);
          hash = seen && Date.now() - seen.at < 60_000 ? seen.hash : hashText(await fetchSpecText(link.path));
          specSeen.set(link.path, { at: seen && Date.now() - seen.at < 60_000 ? seen.at : Date.now(), hash });
        }
        return hash !== link.hash ? c.id : null;
      } catch {
        return null; // offline or gone: nothing to say until it can be read
      }
    }),
  );
  return stale.filter((x): x is string => !!x);
}

const countRequests = (w: Workspace, collectionId: string) => [...under(w.items, collectionId)].filter((i) => w.items.find((x) => x.id === i)?.kind === 'request').length;

/** The ids of a collection and everything in it. */
function under(items: TreeItem[], rootId: string): Set<string> {
  const ids = new Set([rootId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const i of items) if (i.parentId && ids.has(i.parentId) && !ids.has(i.id)) (ids.add(i.id), (grew = true));
  }
  return ids;
}

/** The DoCatz project's environment: URLs refreshed (and its .env when asked), variables added by hand kept. */
function docatzEnvironment(id: string, w: Workspace, p: DoCatzProject, service: string | undefined, envVars: boolean): Workspace {
  const envName = `DoCatz · ${p.name}`;
  const env = w.environments.find((e) => e.name === envName);
  const urls = docatz.urlVariables(p, service);
  const extra = envVars ? docatz.envVariables(p) : [];
  const vars = [...urls, ...extra.filter((v) => !urls.some((u) => u.key === v.key))];
  const merged = env ? [...vars, ...env.variables.filter((v) => !vars.some((x) => x.key === v.key))] : vars;
  return ws.saveEnvironment(id, { id: env?.id ?? uid('e_'), name: envName, variables: merged, shared: env?.shared });
}

/** The DevCatz site's environment: baseUrl (and siteUrl) refreshed (and its .env when asked), hand-made ones kept. */
function devcatzEnvironment(id: string, w: Workspace, site: DevCatzSite, app: string | undefined, envVars: boolean): Workspace {
  const name = `DevCatz · ${site.name}`;
  const env = w.environments.find((e) => e.name === name);
  const extra = envVars ? devcatz.envVariables(site) : [];
  const base = devcatz.baseUrl(site, app);
  const urls = [{ key: 'baseUrl', value: base, enabled: true, secret: false }, ...(base !== site.url ? [{ key: 'siteUrl', value: site.url, enabled: true, secret: false }] : [])];
  const vars = [...urls, ...extra.filter((v) => !urls.some((u) => u.key === v.key))];
  const merged = env ? [...vars, ...env.variables.filter((v) => !vars.some((x) => x.key === v.key) && !(v.key === 'siteUrl' && base === site.url))] : vars;
  return ws.saveEnvironment(id, { id: env?.id ?? uid('e_'), name, variables: merged, shared: env?.shared });
}

/** Links the imported collections to the environment (so sites / projects with the same variable names never mix). */
function linkEnvironment(id: string, w: Workspace, envName: string, collectionIds: string[]): Workspace {
  const envId = w.environments.find((e) => e.name === envName)!.id;
  const cols = w.items.filter((i) => collectionIds.includes(i.id) && i.environmentId !== envId);
  if (cols.length) return ws.saveItems(id, cols.map((c) => ({ ...c, environmentId: envId })));
  return !collectionIds.length && !w.activeEnvironmentId ? ws.setActiveEnvironment(id, envId) : w;
}

/**
 * The collections an earlier import made from this origin prefix (`docatz:<project>:`, `devcatz:<site>:`), with the
 * part after the prefix (service / app dir); `legacy` names one made before origins were kept (by its name).
 */
function importedFrom(w: Workspace, prefix: string, envName: string, legacy: (name: string) => string | null): { col: TreeItem; key: string }[] {
  const envId = w.environments.find((e) => e.name === envName)?.id;
  const out: { col: TreeItem; key: string }[] = [];
  for (const c of w.items) {
    if (c.kind !== 'collection') continue;
    if (c.origin?.startsWith(prefix)) out.push({ col: c, key: c.origin.slice(prefix.length) });
    else if (!c.origin && envId && c.environmentId === envId) {
      const key = legacy(c.name);
      if (key !== null) out.push({ col: c, key });
    }
  }
  return out;
}

/**
 * A collection's own variables as an environment named after it, made active when none is (or the active one would
 * override them). Imported again: the
 * environment of that name gets the variables it lacks, and its values the user changed stay.
 */
function collectionEnvironment(workspaceId: string, w: Workspace, name: string, variables: EnvVariable[]): Workspace {
  const same = w.environments.find((e) => e.name === name);
  const merged = same ? [...same.variables, ...variables.filter((v) => !same.variables.some((x) => x.key === v.key))] : variables;
  w = ws.saveEnvironment(workspaceId, { ...(same ?? { id: uid('e_'), name }), variables: merged });
  // Made active when none is, or when the active one defines the same names: otherwise the collection's requests would
  // go where that environment points (the sample "httpbin" has its own baseUrl).
  const active = w.environments.find((e) => e.id === w.activeEnvironmentId);
  const shadowed = active && active.name !== name && active.variables.some((v) => v.enabled && variables.some((x) => x.key === v.key));
  if (!active || shadowed) w = ws.setActiveEnvironment(workspaceId, (same ?? w.environments[w.environments.length - 1]).id);
  return w;
}

/** Environments that came with a collection (Bruno, Insomnia, Yaak): a name in use gets the collection's in front; it uses the first. */
function bringEnvironments(workspaceId: string, name: string, list: import('@shared/types').Environment[]): import('@shared/types').Environment[] {
  const taken = new Set(ws.load(workspaceId).environments.map((e) => e.name.toLowerCase()));
  const out = list.map((e) => {
    let free = taken.has(e.name.toLowerCase()) ? `${name} · ${e.name}` : e.name;
    for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${name} · ${e.name} ${n}`;
    taken.add(free.toLowerCase());
    return { ...e, name: free };
  });
  for (const e of out) ws.saveEnvironment(workspaceId, e);
  return out;
}

/** An environment of a collection's own variables, which the collection uses (another is a click away in its settings). */
function ownEnvironment(workspaceId: string, collectionId: string, name: string, variables: EnvVariable[]): Workspace {
  let w = ws.load(workspaceId);
  let free = name;
  for (let n = 2; w.environments.some((e) => e.name.toLowerCase() === free.toLowerCase()); n++) free = `${name} ${n}`;
  const env = { id: uid('e_'), name: free, variables };
  w = ws.saveEnvironment(workspaceId, env);
  return ws.saveItems(workspaceId, [{ ...w.items.find((i) => i.id === collectionId)!, environmentId: env.id }]);
}

/** Saves what was found in Postman (export or API) into the workspace: collections, environments, globals. */
function applyPostman(id: string, found: postman.PostmanFound) {
  let w = ws.load(id);
  let sort = w.items.filter((i) => i.kind === 'collection').length;
  const all: TreeItem[] = [];
  for (const c of found.collections) all.push({ ...c.root, sort: sort++ }, ...c.items);
  if (all.length) w = ws.saveItems(id, all);
  // Hoppscotch: the collection's variables are there in every environment that comes with it.
  const shared = found.collections.filter((c) => c.ownEnvironment).flatMap((c) => c.variables ?? []);
  for (const e of found.environments) w = ws.saveEnvironment(id, { ...e, variables: [...e.variables, ...shared.filter((v, n) => !e.variables.some((x) => x.key === v.key) && shared.findIndex((x) => x.key === v.key) === n)] });
  for (const c of found.collections.filter((x) => x.environments?.length)) {
    const mine = bringEnvironments(id, c.root.name, c.environments!);
    w = ws.saveItems(id, [{ ...ws.load(id).items.find((i) => i.id === c.root.id)!, environmentId: mine[0].id }]);
  }
  for (const c of found.collections) if (c.variables?.length) w = c.ownEnvironment ? ownEnvironment(id, c.root.id, c.root.name, c.variables) : collectionEnvironment(id, w, c.root.name, c.variables);
  if (found.globals.length) w = ws.saveGlobals(id, [...w.globals.filter((g) => !found.globals.some((x) => x.key === g.key)), ...found.globals]);
  if (!w.activeEnvironmentId && w.environments.length) w = ws.setActiveEnvironment(id, w.environments[0].id);
  if (w.serverId) void srv.sync(id).then(() => send('app:workspaces', null));
  return {
    workspace: w,
    summary: { collections: found.collections.map((c) => ({ name: c.root.name, requests: c.items.filter((i) => i.kind === 'request').length, notes: c.notes ?? [] })), environments: [...found.environments.map((e) => e.name), ...found.collections.flatMap((c) => (c.environments ?? []).map((e) => e.name))], globals: found.globals.length, skipped: found.skipped.map(shortSkip) },
  };
}

/** A readable name for this computer ("Andi's MacBook Pro"): the hostname can be an IP address on some networks. */
function deviceName(): Promise<string> {
  const fallback = () => {
    const h = (process.env.COMPUTERNAME || hostname()).replace(/\.local$/, '');
    return /^[\d.:]+$/.test(h) ? 'My computer' : h;
  };
  if (process.platform !== 'darwin') return Promise.resolve(fallback());
  return new Promise((resolve) => execFile('/usr/sbin/scutil', ['--get', 'ComputerName'], { timeout: 3000 }, (err, out) => resolve(!err && String(out).trim() ? String(out).trim() : fallback())));
}

function doImport(workspaceId: string, text: string, link?: Omit<SpecLink, 'hash'>) {
  const list = importAll(text);
  // A Hoppscotch export may hold several collections: each comes in, the first one is shown.
  if (list.length > 1) {
    const done = list.map((g) => bringIn(workspaceId, g, text, link));
    return { ...done[done.length - 1], collectionId: done[0].collectionId, count: done.reduce((n, d) => n + d.count, 0), notes: list.flatMap((g) => (g.notes ?? []).map((n) => `${g.root.name} · ${n}`)) };
  }
  return bringIn(workspaceId, list[0], text, link);
}
function bringIn(workspaceId: string, got: ReturnType<typeof importAll>[number], text: string, link?: Omit<SpecLink, 'hash'>) {
  const { root, baseUrl, variables } = got;
  // An OpenAPI document: each request remembers what the spec made, and a file or URL import keeps following it (#92).
  const items = got.openapi ? withBase(got.items) : got.items;
  if (got.openapi && link) root.spec = { ...link, hash: hashText(text) };
  const w0 = ws.load(workspaceId);
  root.sort = w0.items.filter((i) => i.kind === 'collection').length;
  let w = ws.saveItems(workspaceId, [root, ...items]);
  // An OpenAPI server address becomes an environment, so {{baseUrl}} works at once.
  if (baseUrl && !w.environments.some((e) => e.variables.some((v) => v.key === 'baseUrl' && v.value === baseUrl))) {
    w = ws.saveEnvironment(workspaceId, { id: uid('e_'), name: root.name, variables: [{ key: 'baseUrl', value: baseUrl, enabled: true, secret: false }] });
    if (!w.activeEnvironmentId) w = ws.setActiveEnvironment(workspaceId, w.environments[w.environments.length - 1].id);
  }
  if (got.environments?.length) {
    const mine = bringEnvironments(workspaceId, root.name, got.environments);
    w = ws.saveItems(workspaceId, [{ ...ws.load(workspaceId).items.find((i) => i.id === root.id)!, environmentId: mine[0].id }]);
  }
  // A Postman collection's own variables: an environment named after it (DialCatz has no collection scope).
  if (variables?.length) w = got.ownEnvironment ? ownEnvironment(workspaceId, root.id, root.name, variables) : collectionEnvironment(workspaceId, w, root.name, variables);
  return { workspace: w, collectionId: root.id, count: items.filter((i) => i.kind === 'request').length, notes: got.notes ?? [] };
}

function applyMenu(): void {
  const mac = process.platform === 'darwin';
  const cmd = (command: string) => () => send('app:command', command);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      // The app menu's About DialCatz opens Settings → About (Catzoid TODO #62).
      ...(mac
        ? [
            {
              label: app.name,
              submenu: [
                { label: `About ${app.name}`, click: cmd('about') },
                // Check for Updates… right under About (Catzoid #54); "Update Available…" once a version is found.
                { label: updateLabel(), click: cmd('checkUpdates') },
                { type: 'separator' as const },
                { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: cmd('settings') },
                { type: 'separator' as const },
                { role: 'services' as const },
                { type: 'separator' as const },
                { role: 'hide' as const },
                { role: 'hideOthers' as const },
                { role: 'unhide' as const },
                { type: 'separator' as const },
                { role: 'quit' as const },
              ],
            },
          ]
        : []),
      {
        label: 'File',
        submenu: [
          { label: 'New Request', accelerator: 'CmdOrCtrl+N', click: cmd('newRequest') },
          { label: 'New Collection', accelerator: 'CmdOrCtrl+Shift+N', click: cmd('newCollection') },
          { type: 'separator' },
          { label: 'Import…', accelerator: 'CmdOrCtrl+O', click: cmd('import') },
          { type: 'separator' },
          { label: 'Save Request', accelerator: 'CmdOrCtrl+S', click: cmd('save') },
          { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: cmd('closeTab') },
          ...(mac ? [] : [{ type: 'separator' as const }, { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: cmd('settings') }, { type: 'separator' as const }, { label: 'Exit', accelerator: 'Ctrl+Q', click: () => ((userQuit = true), app.quit()) }]),
        ],
      },
      { role: 'editMenu' },
      {
        label: 'Request',
        submenu: [
          { label: 'Send', accelerator: 'CmdOrCtrl+Enter', click: cmd('send') },
          { label: 'Focus Address', accelerator: 'CmdOrCtrl+L', click: cmd('focusUrl') },
        ],
      },
      { role: 'viewMenu' },
      // Windows: no Zoom / Bring All to Front (macOS-only roles).
      mac ? { role: 'windowMenu' as const } : { label: 'Window', submenu: [{ role: 'minimize' as const }, { role: 'close' as const }] },
      {
        role: 'help' as const,
        submenu: [
          { label: 'Report a Bug…', click: cmd('reportBug') },
          { label: 'Send Feedback…', click: cmd('sendFeedback') },
          { type: 'separator' as const },
          { label: 'DialCatz Docs', click: () => void shell.openExternal(`${siteBase()}/docs`) },
          { label: 'Privacy and Data', click: () => void shell.openExternal(`${siteBase()}/docs/privacy-and-data`) },
          ...(mac ? [] : [{ type: 'separator' as const }, { label: updateLabel(), click: cmd('checkUpdates') }, { label: 'About DialCatz', click: cmd('about') }]),
        ],
      },
    ]),
  );
}

/**
 * Windows: the window has no menu bar (titleBarStyle 'hidden' for the title bar overlay), and Electron registers no
 * menu accelerators for such a window. The rail's ☰ button opens the same menu, and the window sends the shortcuts
 * the page left alone to menuKey(), so every menu command and shortcut works as on the Mac. As DBCatz.
 */
function appMenuPopup(x: number, y: number): void {
  if (win && !win.isDestroyed()) Menu.getApplicationMenu()?.popup({ window: win, x: Math.round(x), y: Math.round(y) });
}
/** "CmdOrCtrl+Shift+N" → "ctrl+shift+n" (the form the window builds from a key press). */
const order = (p: string) => ['ctrl', 'alt', 'shift'].indexOf(p) + 1 || 9;
const normalKey = (acc: string) =>
  acc
    .split('+')
    .map((p) => p.toLowerCase())
    .map((p) => (p === 'cmdorctrl' || p === 'commandorcontrol' || p === 'control' ? 'ctrl' : p === 'return' ? 'enter' : p === 'option' ? 'alt' : p))
    .sort((a, b) => order(a) - order(b))
    .join('+');
/** The menu's own items with a shortcut (not roles: text editing keys stay the page's). */
function menuItems(): { key: string; item: Electron.MenuItem }[] {
  const out: { key: string; item: Electron.MenuItem }[] = [];
  const walk = (m: Electron.Menu) =>
    m.items.forEach((i) => {
      if (i.submenu) walk(i.submenu);
      else if (i.accelerator && !i.role && i.visible !== false) out.push({ key: normalKey(String(i.accelerator)), item: i });
    });
  const m = Menu.getApplicationMenu();
  if (m) walk(m);
  return out;
}
const menuShortcuts = (): string[] => [...new Set(menuItems().map((x) => x.key))];
function menuKey(key: string): void {
  // The View menu's roles (zoom, full screen, reload, developer tools).
  if (key.startsWith('role:') && win && !win.isDestroyed()) {
    const wc = win.webContents;
    const role = key.slice(5);
    if (role === 'zoomIn') wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 5));
    else if (role === 'zoomOut') wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -5));
    else if (role === 'resetZoom') wc.setZoomLevel(0);
    else if (role === 'togglefullscreen') win.setFullScreen(!win.isFullScreen());
    else if (role === 'reload') wc.reload();
    else if (role === 'toggleDevTools') wc.toggleDevTools();
    return;
  }
  const hit = menuItems().find((x) => x.key === key && x.item.enabled);
  if (win && !win.isDestroyed() && hit) hit.item.click(undefined, win, win.webContents);
}

function updateLabel(): string {
  const k = updates.current().kind;
  return k === 'available' || k === 'downloading' || k === 'verifying' || k === 'downloaded' ? 'Update Available…' : 'Check for Updates…';
}

// Crash and error reports (Catzoid #65): crashReporter starts before the window; uploads only when the user opted in.
if (primary) reports.init();

if (primary) app.whenReady().then(async () => {
  // Linux AppImage (#86): the install window first; true = restarting from ~/Applications or quitting.
  if (isLinux) {
    offeringInstall = true;
    const stop = await offerAppImageInstall(process.resourcesPath).catch(() => false);
    offeringInstall = false;
    if (stop) return;
  }
  if (app.isPackaged && !isLinux) app.setAsDefaultProtocolClient('dialcatz');
  ws.ensureDefault();
  ws.addProtocolSamples();
  startSupportClock();
  // Once: the cap only trims a cache Chromium opens, and the window's file:// pages never open it, so the dev-mode
  // copies left before the cap (up to 1.2 GB) would stay forever. The V8 Code Cache has no size switch at all and
  // only grows under `bun run dev` (129 MB by 2026-11), so dev mode empties it on every start.
  const caches = session.defaultSession;
  if (!store.extra<boolean>('cachesCleared')) {
    void Promise.all([caches.clearCache(), caches.clearCodeCaches({})])
      .then(() => store.setExtra('cachesCleared', true))
      .catch(() => {});
  } else if (!app.isPackaged) void caches.clearCodeCaches({}).catch(() => {});
  const impl = api() as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const m of API_METHODS) ipcMain.handle(`dialcatz:${m}`, (_e, ...args) => impl[m](...args));
  ipcMain.handle('dialcatz:pendingConnect', () => pendingConnect);
  ipcMain.handle('dialcatz:dismissConnect', () => (pendingConnect = null));
  ipcMain.handle('dialcatz:linksReady', (e) => {
    if (e.sender !== win?.webContents) return;
    windowListens = true;
    for (const [channel, payload] of waitingLinks.splice(0)) send(channel, payload);
  });
  applySettings((s) => send('app:settings', s));
  sockets.onEvent((e) => send('app:ws', e));
  // A sign-in page opens in the browser chosen in Settings (shared with the Catzoid apps).
  oauth.setBrowser((url) => openWeb(url, settings().browser));
  oauth.setDevicePrompt((p) => send('app:oauthDevice', p));
  // Git accounts connected or removed in another Catzoid app; avatars that arrived.
  onSharedChange(() => repos.changed());
  gitHosts.setAccountsListener(() => repos.changed());
  applyMenu();
  createWindow();
  mcatzp = new Mcatzp(api(), {
    show: (ask) => {
      if (ask) createWindow();
      send('app:mcatzpAsk', ask);
    },
    settingsChanged: () => send('app:settings', settings()),
    tabs: async () => (await askWindow<McatzpTab[]>('tabs', null)) ?? [],
    tabResponse: (tab) => askWindow<McatzpTabResponse>('response', tab),
    runState: () => askWindow<McatzpRun>('runState', null),
    open: (page) => send('app:mcatzpOpen', page),
    refresh: () => send('app:mcatzpRefresh', null),
    command: windowCommand,
    gitDiscard: (id, files) => repos.discard(id, files),
  });
  void mcatzp.set(settings().mcatzp.on).catch(() => undefined);
  setTimeout(() => void checkMcatzpUpdate(), 30_000);
  setInterval(() => void checkMcatzpUpdate(), MCATZP_UPDATE_EVERY_MS);
  // Updates (Catzoid #54): every state change reaches the window and relabels the menu item.
  let lastKind = '';
  updates.init(
    (st) => {
      send('app:update', st);
      if (st.kind !== lastKind) (lastKind = st.kind), applyMenu();
    },
    () => {
      if (!win) createWindow();
      win?.show();
      win?.focus();
      send('app:command', 'whatsNew');
    },
    () => !!win && !win.isDestroyed() && win.isVisible() && win.isFocused(),
  );
  // Ratings sent without a connection go by themselves (Catzoid #96).
  reviews.start(() => send('app:settings', settings()));
  // "How did you hear about DialCatz?" answers given offline, the same way (Catzoid #101).
  heardfrom.start(() => send('app:settings', settings()));
  const link = process.argv.find((a) => a.startsWith('dialcatz://'));
  if (link) handleLink(link);
  // Team workspaces: refresh identities, then sync every minute while the app runs.
  live.hooks({ presence: (id, list) => send('app:presence', { workspaceId: id, presence: list }), synced: () => send('app:synced', null), renamed: () => send('app:workspaces', null) });
  // A workspace folder changed from outside (git pull, an editor): the window reloads it.
  ws.onFolderChange(() => (send('app:synced', null), send('app:workspaces', null)));
  void Promise.all(srv.servers().map((s) => srv.refresh(s.id)))
    .then(() => srv.syncAll())
    .then(() => (live.refresh(), send('app:workspaces', null)));
  setInterval(() => void srv.syncAll().then(() => send('app:synced', null)), 60_000);
});
