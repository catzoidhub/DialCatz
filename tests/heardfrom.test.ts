import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';

/**
 * "How did you hear about DialCatz?" (Catzoid #101, as DevCatz's test) against a scratch site: the list with its
 * fallback, the body sent, replace, refused answers and the offline queue. Never the real catzoid.com.
 */
type Req = { method: string; path: string; body: unknown };
const seen: Req[] = [];
let mode: 'ok' | 'down' | 'invalid' | 'no-sources' = 'ok';
let answered = false;

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const body = req.method === 'POST' ? await req.json() : null;
    seen.push({ method: req.method, path, body });
    if (mode === 'down') return new Response('{}', { status: 503 });
    if (path === '/api/heard-from/sources') {
      if (mode === 'no-sources') return Response.json({ error: 'not found' }, { status: 404 });
      return Response.json({ sources: [{ id: 'search', label: 'Search (site)' }, { id: 'catzoid-app', label: 'Another Catzoid app' }, { id: 'other', label: 'Other' }] });
    }
    if (path === '/api/dialcatz/heard-from') {
      if (mode === 'invalid') return Response.json({ error: 'invalid answer', issues: ['detail: looks like spam (links)'] }, { status: 422 });
      const created = !answered;
      answered = true;
      return Response.json({ ok: true, created, source: (body as { source: string }).source }, { status: created ? 201 : 200 });
    }
    return Response.json({ error: 'not found' }, { status: 404 });
  },
});
afterAll(() => server.stop(true));

const support: Record<string, unknown> = {};
mock.module('electron', () => ({ app: { getVersion: () => '9.9.9', isPackaged: false } }));
mock.module('../src/main/shared', () => ({ siteBase: () => `http://127.0.0.1:${server.port}` }));
mock.module('../src/main/settings', () => ({ settings: () => ({ support }), setSupport: (p: Record<string, unknown>) => Object.assign(support, p) }));
mock.module('../src/main/reports', () => ({ installId: () => 'test-install-0001' }));
mock.module('../src/main/platform', () => ({ isWin: false, isLinux: false }));

const h = await import('../src/main/heardfrom');

beforeEach(() => {
  seen.length = 0;
  mode = 'ok';
});

describe('heard from', () => {
  test('the site list, else the bundled one', async () => {
    expect((await h.sources()).map((s) => s.label)).toEqual(['Search (site)', 'Another Catzoid app', 'Other']);
  });

  test('sends exactly the preview body, then replaces', async () => {
    expect(await h.send('github', 'ignored')).toEqual({ sent: true, queued: false });
    expect(seen[0].path).toBe('/api/dialcatz/heard-from');
    expect(seen[0].body).toEqual({ ...h.body('github', null), installId: 'test-install-0001', version: '9.9.9' });
    expect(support.heard).toMatchObject({ source: 'github', detail: null });
    await h.send('other', '  a  podcast\nabout APIs ');
    expect((seen[1].body as { detail: string }).detail).toBe('a podcast about APIs');
    await h.send('catzoid-app', 'devcatz');
    expect((seen[2].body as { detail: string }).detail).toBe('devcatz');
  });

  test('a refused answer says why and is not kept', async () => {
    mode = 'invalid';
    await expect(h.send('other', 'http://spam')).rejects.toThrow('Your answer: looks like spam (links)');
    await expect(h.send('Not An Id', null)).rejects.toThrow('Pick one of the answers');
  });

  test('offline: queued, kept, sent later; refused later: dropped', async () => {
    mode = 'down';
    expect(await h.send('friend', null)).toEqual({ sent: false, queued: true });
    expect(support.heardQueued).toMatchObject({ source: 'friend' });
    expect(support.heard).toMatchObject({ source: 'friend' });
    mode = 'ok';
    await h.flush();
    expect(support.heardQueued).toBeNull();
    expect(seen.at(-1)?.body).toMatchObject({ source: 'friend' });
    mode = 'down';
    await h.send('other', 'spam later');
    mode = 'invalid';
    await h.flush();
    expect(support.heardQueued).toBeNull();
    expect(support.heard).toBeNull();
  });
});
