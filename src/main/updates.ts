import { app, Notification } from 'electron';
import updaterPkg, { CancellationToken, type ProgressInfo, type UpdateInfo } from 'electron-updater';
import type { ReleaseNote, UpdatePrefs, UpdateState } from '@shared/types';
import { installId } from './reports';
import { siteBase } from './shared';
import { downloadLink } from '@shared/platform';
import { store } from './store';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runAsRootLinux, shq } from './linuxadmin';

/**
 * In-app updates (Catzoid family #54) with electron-updater. The feed is the Catzoid site's
 * `<site>/updates/dialcatz/` (generic provider: latest-mac.yml / beta-mac.yml from the newest GitHub release, the zip
 * redirected to its asset); the site address is the one shared by the Catzoid apps, so dev.catzoid.tech → catzoid.com
 * needs no new build. The repo is private, so there is no GitHub fallback in the app (it would need a token).
 * Nothing downloads without the user: a check finds a version, the What's New dialog offers it, the download is
 * checked (SHA-512 from the yml, then Squirrel.Mac checks the Developer ID signature) and installs on restart or quit.
 * DIALCATZ_UPDATE_FEED points the feed elsewhere for tests.
 */

const { autoUpdater } = updaterPkg;
const KEY = 'updates';
const FIRST_CHECK = 30_000;
const EVERY = 6 * 60 * 60_000;
const DEFAULTS: UpdatePrefs = { auto: true, channel: 'stable', notify: true, skipped: null, lastChecked: null, dialog: true, promptAt: null };

let state: UpdateState = { kind: 'idle' };
let manual = false;
let cancel: CancellationToken | null = null;
let notified: string | null = null;
let timer: NodeJS.Timeout | null = null;
let send: (s: UpdateState) => void = () => {};
let onOpen: () => void = () => {};
/** The window is in front and opens What's New by itself (Catzoid #97): the notification would only repeat it. */
let inFront: () => boolean = () => false;

export function prefs(): UpdatePrefs {
  const p = store.extra<Partial<UpdatePrefs>>(KEY) ?? {};
  return {
    auto: p.auto !== false,
    channel: p.channel === 'beta' ? 'beta' : 'stable',
    notify: p.notify !== false,
    skipped: typeof p.skipped === 'string' ? p.skipped : null,
    lastChecked: typeof p.lastChecked === 'number' ? p.lastChecked : null,
    dialog: p.dialog !== false,
    promptAt: typeof p.promptAt === 'number' ? p.promptAt : null,
  };
}
function savePrefs(patch: Partial<UpdatePrefs>): UpdatePrefs {
  const next = { ...prefs(), ...patch };
  store.setExtra(KEY, next);
  return next;
}

export function setPrefs(patch: Partial<Pick<UpdatePrefs, 'auto' | 'channel' | 'notify' | 'dialog' | 'promptAt'>>): UpdatePrefs {
  const clean: Partial<UpdatePrefs> = {};
  if (typeof patch.auto === 'boolean') clean.auto = patch.auto;
  if (patch.channel === 'stable' || patch.channel === 'beta') clean.channel = patch.channel;
  if (typeof patch.notify === 'boolean') clean.notify = patch.notify;
  if (typeof patch.dialog === 'boolean') clean.dialog = patch.dialog;
  if (typeof patch.promptAt === 'number' && Number.isFinite(patch.promptAt)) clean.promptAt = patch.promptAt;
  const next = savePrefs(clean);
  schedule();
  return next;
}

const feed = () => process.env.DIALCATZ_UPDATE_FEED || `${siteBase()}/updates/dialcatz/`;
/** The site's download link for this computer's build, for when an update fails ("Download from the site"). */
const downloadPage = () => downloadLink(siteBase(), 'dialcatz', process.platform, process.arch) ?? undefined;

function set(next: UpdateState) {
  state = next;
  send(state);
}

export const current = () => state;

/** Plain words for what went wrong, with the host the user can check. */
function friendly(e: unknown): string {
  const msg = String((e as Error)?.message ?? e);
  const host = (() => {
    try {
      return new URL(feed()).host;
    } catch {
      return 'the Catzoid site';
    }
  })();
  if (/\b404\b|Cannot find latest|No update feed|Not found/i.test(msg)) return `${host} has no DialCatz update feed yet. Try again later, or download DialCatz from the site.`;
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|net::ERR_|getaddrinfo|socket hang up/i.test(msg)) return `DialCatz could not reach ${host}. Check the internet connection and try again.`;
  if (/sha512|checksum|signature|code ?sign|not signed|Could not get code signature/i.test(msg)) return 'The downloaded update could not be verified, so it was not installed. Try again, or download DialCatz from the site.';
  if (/cancel/i.test(msg)) return 'The download was cancelled.';
  return `The update did not work: ${msg.split('\n')[0].slice(0, 200)}`;
}

/** Compares x.y.z versions (pre-release tags sort before the release). */
function cmp(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split(/[.-]/);
  const pb = b.replace(/^v/, '').split(/[.-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '';
    const y = pb[i] ?? '';
    if (x === y) continue;
    if (i >= 3) return x === '' ? 1 : y === '' ? -1 : x.localeCompare(y);
    return (Number(x) || 0) - (Number(y) || 0);
  }
  return 0;
}

/**
 * The notes of every version after the installed one up to the new one (the site's releases list), newest first; else
 * the yml's own notes (empty for our builds). "Sometimes no notes" (user, 2026-11-18, all four apps): one slow or failed
 * request, or the site's GitHub cache not having the new release yet, left What's New empty until the next check 6 h
 * later. Now three tries here, and refetches while the newest version's notes are missing (retryNotes, refreshNotes).
 */
async function notesBetween(from: string, to: string, info: UpdateInfo): Promise<ReleaseNote[]> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, attempt * 3000));
    try {
      const r = await fetch(`${siteBase()}/api/dialcatz/releases`, { signal: AbortSignal.timeout(15_000) });
      if (!r.ok) continue;
      const list = (await r.json()) as { version: string; date: string; notes: string }[];
      const picked = list.filter((x) => cmp(x.version, from) > 0 && cmp(x.version, to) <= 0).map((x) => ({ version: x.version, date: x.date, notes: x.notes ?? '' }));
      if (picked.length) return picked.sort((a, b) => cmp(b.version, a.version));
      break; // answered, but without this release yet: retryNotes picks it up
    } catch {
      /* next try */
    }
  }
  const own = typeof info.releaseNotes === 'string' ? info.releaseNotes : Array.isArray(info.releaseNotes) ? info.releaseNotes.map((n) => n.note ?? '').join('\n\n') : '';
  return [{ version: info.version, date: info.releaseDate ?? '', notes: own.replace(/<[^>]+>/g, '') }];
}

let lastInfo: UpdateInfo | null = null;

/** Linux: the package electron-builder built this copy as ('deb', 'rpm' …, its resources/package-type); null for an AppImage. */
function linuxPackageType(): string | null {
  if (process.platform !== 'linux' || process.env.APPIMAGE) return null;
  try {
    return readFileSync(join(process.resourcesPath, 'package-type'), 'utf8').trim() || null;
  } catch {
    return null;
  }
}

/** The file in the feed this copy downloads: its size is the one What's New shows (not the feed's first file). */
function ownFile(url: string): boolean {
  if (process.platform === 'darwin') return url.endsWith('.zip');
  if (process.platform === 'win32') return url.endsWith('.exe');
  return linuxPackageType() === 'deb' ? url.endsWith('.deb') : url.endsWith('.AppImage');
}
let notesTimer: NodeJS.Timeout | null = null;

/** The offered version's notes are missing (see notesBetween). */
const notesMissing = () => {
  const s = state;
  return s.kind === 'available' && !s.notes.find((n) => n.version === s.version)?.notes.trim();
};

function stopNotes() {
  if (notesTimer) clearInterval(notesTimer);
  notesTimer = null;
}

/** Fetches the notes again while they are missing: every 5 minutes for an hour (retryNotes), and when What's New opens. */
export async function refreshNotes(): Promise<void> {
  const info = lastInfo;
  if (!info || !notesMissing() || state.kind !== 'available') return stopNotes();
  const { version, current: from } = state;
  const notes = await notesBetween(from, version, info);
  if (info !== lastInfo || state.kind !== 'available' || state.version !== version) return;
  if (notes.some((n) => n.notes.trim())) set({ ...state, notes });
  if (!notesMissing()) stopNotes();
}

function retryNotes() {
  stopNotes();
  if (!notesMissing()) return;
  let left = 12;
  notesTimer = setInterval(() => {
    if (--left < 0) return stopNotes();
    void refreshNotes();
  }, 5 * 60_000);
}

function notify(version: string) {
  const p = prefs();
  if (manual || !p.notify || notified === version || (p.dialog && inFront()) || !Notification.isSupported()) return;
  notified = version;
  const n = new Notification({ title: `DialCatz ${version} is available`, body: 'Click to see what’s new.' });
  n.on('click', () => onOpen());
  n.show();
}

export async function check(byUser: boolean): Promise<UpdateState> {
  if (state.kind === 'downloading' || state.kind === 'verifying' || state.kind === 'downloaded' || state.kind === 'checking') return state;
  manual = byUser;
  autoUpdater.setFeedURL({ provider: 'generic', url: feed(), channel: prefs().channel === 'beta' ? 'beta' : 'latest' });
  autoUpdater.allowPrerelease = prefs().channel === 'beta';
  // X-Catzoid-Install / -Version / -Channel on every feed request, like the other Catzoid apps (Catzoid #28 / #65)
  autoUpdater.requestHeaders = { 'X-Catzoid-Install': installId(), 'X-Catzoid-Version': app.getVersion(), 'X-Catzoid-Channel': String(prefs().channel) };
  set({ kind: 'checking', manual: byUser });
  try {
    const r = await autoUpdater.checkForUpdates();
    savePrefs({ lastChecked: Date.now() });
    const info = r?.updateInfo;
    if (!info || !r?.isUpdateAvailable || cmp(info.version, app.getVersion()) <= 0) {
      set({ kind: 'none', version: app.getVersion(), manual: byUser });
    } else if (!byUser && prefs().skipped === info.version) {
      set({ kind: 'idle' });
    } else {
      const own = info.files?.find((f) => ownFile(f.url)) ?? info.files?.[0];
      set({ kind: 'available', version: info.version, current: app.getVersion(), size: own?.size ?? null, notes: await notesBetween(app.getVersion(), info.version, info) });
      lastInfo = info;
      retryNotes();
      notify(info.version);
    }
  } catch (e) {
    savePrefs({ lastChecked: Date.now() });
    // No Windows or Linux build on the feed yet (latest.yml / latest-linux.yml missing): nothing newer for this copy,
    // not a failure. As DBCatz and DoCatz.
    if (process.platform !== 'darwin' && /\b404\b|Cannot find latest/i.test(String((e as Error)?.message ?? e))) set({ kind: 'none', version: app.getVersion(), manual: byUser });
    else set(byUser ? { kind: 'error', message: friendly(e), manual: true, download: downloadPage() } : { kind: 'idle' });
  }
  return state;
}

export async function download(): Promise<void> {
  if (state.kind !== 'available') return;
  const version = state.version;
  const back = state;
  cancel = new CancellationToken();
  set({ kind: 'downloading', version, percent: 0, transferred: 0, total: back.size ?? 0, bytesPerSecond: 0 });
  try {
    // The install id reaches catzoid.com only, never GitHub (Catzoid #90): the zip / exe (and blockmaps) are 302s
    // from catzoid.com/updates/… to release-assets.githubusercontent.com, and electron-updater keeps these headers
    // across that redirect. The yml request already counted the check; electron-updater reads the headers at
    // download time (computeRequestHeaders), so clearing them here covers the download. The next check sets them again.
    autoUpdater.requestHeaders = null;
    await autoUpdater.downloadUpdate(cancel);
  } catch (e) {
    if (cancel?.cancelled) set(back);
    else set({ kind: 'error', message: friendly(e), manual: true, download: downloadPage() });
  } finally {
    cancel = null;
  }
}

export function cancelDownload(): void {
  cancel?.cancel();
}

export async function install(when: 'now' | 'quit'): Promise<void> {
  if (state.kind !== 'downloaded') return;
  if (when === 'now') {
    // Linux .deb: installed before DialCatz quits, with one password; a cancel or a refusal throws and nothing quits.
    if (await installDeb()) {
      // Installed: nothing is left for the quit (an earlier "Install when I quit" included).
      if (state.kind === 'downloaded') set({ ...state, onQuit: false });
      app.relaunch();
      app.quit();
      return;
    }
    // isForceRunAfter true: the new version opens after the swap. Silent on Windows: the installer is the assisted
    // NSIS one (oneClick false), and run without /S it showed its "Who should this application be installed for?"
    // page and waited for a click while DialCatz was already gone (seen in the VM, 1.2.2 → 1.2.3, 2026-11-18).
    setImmediate(() => autoUpdater.quitAndInstall(process.platform === 'win32', true));
  } else {
    // A .deb installs on quit through installOnQuitDeb, never through electron-updater's dpkg -i.
    autoUpdater.autoInstallOnAppQuit = linuxPackageType() !== 'deb';
    set({ ...state, onQuit: true });
  }
}

/**
 * Linux .deb (as DevCatz's AppUpdater.installDeb): installs the downloaded package with one password (polkit), and
 * apt-get waits up to 3 minutes for another package manager instead of failing. electron-updater's own route runs
 * `dpkg -i`, which fails at once while Ubuntu's apt-daily / unattended-upgrades holds the lock (right after a boot),
 * then asks for the password a second time for `apt-get install -f`, and leaves the app open with no error (DevCatz in
 * the Ubuntu VM, 1.2.36 → 1.2.37, 2026-11-30). False for every other build. Throws when cancelled or refused.
 */
function installDeb(): Promise<boolean> {
  // A second Restart click while the password dialog is open waits for the same install.
  debInstall ??= runDebInstall().finally(() => (debInstall = null));
  return debInstall;
}
let debInstall: Promise<boolean> | null = null;

async function runDebInstall(): Promise<boolean> {
  if (linuxPackageType() !== 'deb') return false;
  const file = (autoUpdater as unknown as { installerPath?: string | null }).installerPath;
  if (!file) throw new Error('The downloaded update is gone: download it again.');
  const r = await runAsRootLinux(`apt-get install -y --allow-downgrades ${shq(file)}`);
  if (r.ok) {
    autoUpdater.autoInstallOnAppQuit = false;
    return true;
  }
  if (r.cancelled) throw new Error('Cancelled');
  if (/Could not get lock|lock-frontend|is held by process/i.test(r.message)) {
    throw new Error('Another program is still installing software (Software Updater, automatic updates). Try again when it has finished.');
  }
  const line = r.message.split('\n').filter((l) => /^E:/.test(l)).pop() ?? r.message.split('\n').pop() ?? '';
  throw new Error(`The update could not be installed: ${line.replace(/^E:\s*/, '')}`);
}

/**
 * Linux .deb, "Install when I quit": true when quitting should wait for installDeb first (a downloaded update the user
 * chose to install on quit). The caller holds the quit, runs installOnQuitDeb, then quits again.
 */
export const debOnQuit = (): boolean => linuxPackageType() === 'deb' && state.kind === 'downloaded' && state.onQuit;
/** Quiet on a cancel or a failure: the update stays downloaded and What's New offers it again. */
export async function installOnQuitDeb(): Promise<void> {
  await installDeb().catch((e) => console.error('install on quit:', (e as Error).message));
}

export function skip(version: string): void {
  savePrefs({ skipped: String(version) });
  if (state.kind === 'available') set({ kind: 'idle' });
}

function schedule() {
  if (timer) clearInterval(timer);
  timer = null;
  if (!prefs().auto) return;
  timer = setInterval(() => void check(false), EVERY);
}

/**
 * Wires the updater: `onState` reaches the window, `open` shows it with the What's New dialog (a notification click),
 * `front` says whether the window is visible and focused.
 */
export function init(onState: (s: UpdateState) => void, open: () => void, front: () => boolean = () => false): void {
  send = onState;
  onOpen = open;
  inFront = front;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = null;
  // A build folder (`electron .`) has no app-update.yml; checks there only run against a test feed.
  if (!app.isPackaged) {
    if (!process.env.DIALCATZ_UPDATE_FEED) return;
    autoUpdater.forceDevUpdateConfig = true;
  }
  autoUpdater.on('download-progress', (p: ProgressInfo) => {
    if (state.kind !== 'downloading') return;
    if (p.percent >= 100) set({ kind: 'verifying', version: state.version });
    else set({ ...state, percent: p.percent, transferred: p.transferred, total: p.total, bytesPerSecond: p.bytesPerSecond });
  });
  autoUpdater.on('update-downloaded', (info: UpdateInfo) => set({ kind: 'downloaded', version: info.version, onQuit: false }));
  setTimeout(() => {
    if (prefs().auto) void check(false);
  }, FIRST_CHECK);
  schedule();
}
