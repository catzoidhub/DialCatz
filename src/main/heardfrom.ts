import { app } from 'electron';
import type { HeardSource } from '@shared/types';
import { isLinux, isWin } from './platform';
import { installId } from './reports';
import { setSupport, settings } from './settings';
import { siteBase } from './shared';

/**
 * "How did you hear about DialCatz?" (Catzoid #101, as DevCatz's heardfrom.ts), one click inside the Support Catzoid
 * card or Settings → About:
 *  · the answers come from `GET <site>/api/heard-from/sources` (one list for the four apps), this bundled copy when the
 *    site cannot be reached;
 *  · an answer goes to `POST <site>/api/dialcatz/heard-from` with the install id (#90: catzoid.com only), the version
 *    and the build; one answer per install, answering again replaces it;
 *  · sent only when an answer is clicked (Other: when Send is pressed); Skip sends nothing;
 *  · no connection / the site busy → kept as `support.heardQueued` and sent again quietly (launch + every hour), as
 *    ratings are.
 */

const PLATFORM = isWin ? 'win-x64' : isLinux ? (process.arch === 'arm64' ? 'linux-arm64' : 'linux-x64') : process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
const HOUR = 60 * 60 * 1000;
export const HEARD_DETAIL_MAX = 200;

/** The site's list as of 2026-11-30 (Catzoid apps/api/internal/heardfrom), used when it cannot be fetched. */
const BUNDLED: HeardSource[] = [
  { id: 'search', label: 'Search (Google, Bing …)' },
  { id: 'ai', label: 'An AI assistant' },
  { id: 'github', label: 'GitHub' },
  { id: 'social', label: 'Social media or a community' },
  { id: 'blog-video', label: 'A blog, newsletter or video' },
  { id: 'friend', label: 'A friend or colleague' },
  { id: 'catzoid-app', label: 'Another Catzoid app' },
  { id: 'other', label: 'Other' },
];

let onChange: () => void = () => undefined;
let timer: ReturnType<typeof setInterval> | null = null;
let list: { at: number; sources: HeardSource[] } | null = null;

/** Sends a queued answer a minute after launch, then every hour while one waits. `changed` tells the window. */
export function start(changed: () => void): void {
  onChange = changed;
  if (timer) return;
  setTimeout(() => void flush(), 60_000);
  timer = setInterval(() => void flush(), HOUR);
}

/** The answers to offer, from the site (kept an hour), else the bundled copy. */
export async function sources(): Promise<HeardSource[]> {
  if (list && Date.now() - list.at < HOUR) return list.sources;
  try {
    const res = await fetch(`${siteBase()}/api/heard-from/sources`, { signal: AbortSignal.timeout(8_000) });
    const body = (await res.json().catch(() => null)) as { sources?: HeardSource[] } | null;
    const got = (body?.sources ?? []).filter((s) => typeof s?.id === 'string' && typeof s?.label === 'string' && /^[a-z-]{1,40}$/.test(s.id));
    if (res.ok && got.some((s) => s.id === 'other')) {
      list = { at: Date.now(), sources: got.map((s) => ({ id: s.id, label: s.label.slice(0, 80) })) };
      return list.sources;
    }
  } catch {
    /* offline: the bundled list */
  }
  return BUNDLED;
}

/** Exactly what an answer sends (Preview what is sent). */
export function body(source: string, detail: string | null): Record<string, unknown> {
  return { installId: installId(), source, detail, version: app.getVersion(), platform: PLATFORM, os: process.platform, arch: process.arch };
}

/** Sends the answer and keeps it as "your answer". `queued`: no connection, it goes later by itself. */
export async function send(source: string, detail: string | null): Promise<{ sent: boolean; queued: boolean }> {
  const id = String(source ?? '').trim();
  if (!/^[a-z-]{1,40}$/.test(id)) throw new Error('Pick one of the answers');
  const d = id === 'other' || id === 'catzoid-app' ? (detail ?? '').replace(/\s+/g, ' ').trim().slice(0, HEARD_DETAIL_MAX) || null : null;
  const r = await post(id, d);
  if (r === 'retry') {
    setSupport({ heard: { source: id, detail: d, at: Date.now() }, heardQueued: { source: id, detail: d, at: Date.now() } });
    onChange();
    return { sent: false, queued: true };
  }
  if (typeof r === 'string') throw new Error(r);
  return { sent: true, queued: false };
}

export async function flush(): Promise<void> {
  const q = settings().support.heardQueued;
  if (!q) return;
  const r = await post(q.source, q.detail);
  // Refused for good (e.g. the text): drop it rather than retry forever; About offers to answer again.
  if (r !== 'retry' && typeof r === 'string') {
    setSupport({ heardQueued: null, heard: null });
    onChange();
  }
}

/** True when stored, 'retry' (no connection, busy, the site down) or the site's reason in plain words. */
async function post(source: string, detail: string | null): Promise<'retry' | string | true> {
  try {
    const res = await fetch(`${siteBase()}/api/dialcatz/heard-from`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body(source, detail)),
      signal: AbortSignal.timeout(15_000),
    });
    const answer = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; issues?: string[] } | null;
    if (res.ok && answer?.ok) {
      setSupport({ heardQueued: null, heard: { source, detail, at: Date.now() } });
      onChange();
      return true;
    }
    // The site down or busy, or an older site without this yet (a 404 that is not "unknown app"): later.
    if (res.status >= 500 || (res.status === 429 && /right now/.test(answer?.error ?? '')) || (res.status === 404 && answer?.error !== 'unknown app')) return 'retry';
    if (res.status === 429) return 'You answered a few times already: try again in an hour.';
    const issues = (answer?.issues ?? []).map((i) => i.replace(/^detail: /, 'Your answer: '));
    return [answer?.error === 'invalid answer' ? '' : answer?.error, ...issues].filter(Boolean).join('; ') || `The site answered HTTP ${res.status}`;
  } catch {
    return 'retry';
  }
}
