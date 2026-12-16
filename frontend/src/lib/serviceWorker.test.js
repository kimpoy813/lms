// @vitest-environment node
//
// The service worker (public/sw.js), run here with a pretend browser around it: which requests it
// answers, what it keeps, and what it must leave alone.
import fs from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';

const source = fs.readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://school.example';

let listeners;
let stored; // what is in the cache: key → body
let network; // path → { ok, body } or 'down'
let asked; // what went to the network
  let skipCalls;
  let shownNotifications;
  let openedWindows;
  let windowClients;
  let rejectNotificationOnce;

  const self = {
    location: { origin: ORIGIN },
    addEventListener: (name, fn) => { listeners[name] = fn; },
    skipWaiting: async () => { skipCalls += 1; },
    registration: {
      showNotification: async (title, options) => {
        if (rejectNotificationOnce) {
          rejectNotificationOnce = false;
          throw new Error('Browser rejected an optional notification option');
        }
        shownNotifications.push({ title, options });
      },
    },
    clients: {
      claim: async () => {},
      matchAll: async () => windowClients,
      openWindow: async (url) => { openedWindows.push(url); return { url }; },
    },
  };

/** Starts the worker's script the way a browser would, and lets it install itself. */
async function start() {
  listeners = {};
  stored = new Map();
  asked = [];
  skipCalls = 0;
  shownNotifications = [];
  openedWindows = [];
  windowClients = [];
  rejectNotificationOnce = false;
  const cache = {
    addAll: async (paths) => { for (const path of paths) stored.set(path, `shell:${path}`); },
    put: async (key, response) => { stored.set(typeof key === 'string' ? key : new URL(key.url).pathname, response.body); },
  };
  const caches = {
    open: async () => cache,
    keys: async () => [],
    delete: async () => true,
    match: async (key) => {
      const path = typeof key === 'string' ? key : new URL(key.url).pathname;
      return stored.has(path) ? { ok: true, body: stored.get(path), fromCache: true } : undefined;
    },
  };
  const fetch = async (request) => {
    const path = new URL(request.url).pathname;
    asked.push(path);
    const answer = network[path] ?? network['*'];
    if (answer === 'down' || !answer) throw new TypeError('Failed to fetch');
    return { ...answer, clone() { return { ...answer }; } };
  };
  new Function('self', 'caches', 'fetch', 'URL', source)(self, caches, fetch, URL);
  let installing;
  listeners.install({ waitUntil: (promise) => { installing = promise; } });
  await installing;
  asked.length = 0;
}

/** One request through the worker. `handled: false` means the browser deals with it as if there were no worker. */
async function request(path, { mode = 'cors', method = 'GET', origin = ORIGIN } = {}) {
  let answer;
  listeners.fetch({ request: { url: `${origin}${path}`, method, mode }, respondWith: (promise) => { answer = promise; } });
  if (answer === undefined) return { handled: false };
  const response = await answer;
  await new Promise((resolve) => setTimeout(resolve, 0)); // what it keeps is written after it answers
  return { handled: true, response };
}

const page = (body) => ({ ok: true, body });

beforeEach(async () => {
  network = { '*': page('the app') };
  await start();
});

describe('the service worker', () => {
  it('keeps the app’s shell and offline fallback for when the network is away', async () => {
    expect([...stored.keys()]).toEqual(['/', '/offline.html', '/compat.js', '/theme-init.js', '/boot-status.js', '/manifest.webmanifest', '/icons/icon-192-de601604.png', '/icons/icon-512-b7d5dbc8.png', '/icons/badge-96-3d0b4bc5.png', '/branding/discenda-logo-light.png', '/branding/discenda-logo-dark.png']);
    const online = await request('/classes/abc/grades', { mode: 'navigate' });
    expect(online.response.body).toBe('the app');
    expect(stored.get('/')).toBe('the app');
    network = { '*': 'down' };
    const offline = await request('/dashboard', { mode: 'navigate' });
    expect(offline.response).toMatchObject({ body: 'the app', fromCache: true });

    // If '/' was cleared from cache, falls back to /offline.html
    stored.delete('/');
    const offlineFallback = await request('/dashboard', { mode: 'navigate' });
    expect(offlineFallback.response).toMatchObject({ body: 'shell:/offline.html', fromCache: true });
  });

  it('never touches the API, health checks, assetlinks, the live socket or other sites', async () => {
    expect(await request('/api/gradebook/classes/abc')).toEqual({ handled: false });
    expect(await request('/api/files/abc', { mode: 'navigate' })).toEqual({ handled: false });
    expect(await request('/socket.io/?EIO=4')).toEqual({ handled: false });
    expect(await request('/.well-known/assetlinks.json')).toEqual({ handled: false });
    expect(await request('/healthz')).toEqual({ handled: false });
    expect(await request('/readyz')).toEqual({ handled: false });
    expect(await request('/api/auth/login', { method: 'POST' })).toEqual({ handled: false });
    expect(await request('/tiles/1/2/3.png', { origin: 'https://tiles.example' })).toEqual({ handled: false });
    expect(asked).toEqual([]);
  });

  it('leaves the frame for Python programs to the server, and never takes it for the app’s page', async () => {
    network['/pyrunner/frame.html'] = page('the sandbox');
    expect(await request('/pyrunner/frame.html', { mode: 'navigate' })).toEqual({ handled: false });
    expect(await request('/pyrunner/frame.html')).toEqual({ handled: false });
    expect(asked).toEqual([]);
    expect(stored.get('/')).toBe('shell:/');
  });

  it('does not let a page that is a file replace the app’s page', async () => {
    await request('/dashboard', { mode: 'navigate' });
    network['/offline.html'] = page('the offline page');
    const direct = await request('/offline.html', { mode: 'navigate' });
    expect(direct.response.body).toBe('the offline page');
    expect(stored.get('/')).toBe('the app');
    network['*'] = { ok: false, body: 'error page' };
    await request('/dashboard', { mode: 'navigate' });
    expect(stored.get('/')).toBe('the app');
  });

  it('caches build assets cache-first, and keeps files whose name does not change offline-ready', async () => {
    network['/assets/pyodide.asm-abc123.wasm'] = page('python');
    expect((await request('/assets/pyodide.asm-abc123.wasm')).response.body).toBe('python');
    expect((await request('/assets/pyodide.asm-abc123.wasm')).response).toMatchObject({ body: 'python', fromCache: true });

    // Shell files stay network-first online and fall back to cache offline
    network['/theme-init.js'] = page('fresh-theme');
    network['/boot-status.js'] = page('fresh-boot');
    network['/compat.js'] = page('fresh-compat');
    expect((await request('/theme-init.js')).response.body).toBe('fresh-theme');
    expect((await request('/boot-status.js')).response.body).toBe('fresh-boot');
    expect((await request('/compat.js')).response.body).toBe('fresh-compat');
    network = { '*': 'down' };
    expect((await request('/theme-init.js')).response).toMatchObject({ body: 'fresh-theme', fromCache: true });
    expect((await request('/boot-status.js')).response).toMatchObject({ body: 'fresh-boot', fromCache: true });
    expect((await request('/compat.js')).response).toMatchObject({ body: 'fresh-compat', fromCache: true });

    // Non-shell arbitrary root files stay unhandled
    expect(await request('/robots.txt')).toEqual({ handled: false });
  });

  it('shows a replaced icon or screenshot at once instead of an old copy kept in the cache', async () => {
    // The install kept the icon, so the cache answers first if the worker is allowed to use it.
    expect(stored.has('/icons/icon-192-de601604.png')).toBe(true);
    expect(stored.has('/icons/icon-512-b7d5dbc8.png')).toBe(true);
    expect(stored.has('/icons/badge-96-3d0b4bc5.png')).toBe(true);

    // An icon that was not part of this version's install is still looked after: the browser asks
    // the server for it, and the answer is kept for when the network is away.
    network['/icons/icon-192-0123abcd.png'] = page('new-logo');
    expect((await request('/icons/icon-192-0123abcd.png')).response).toMatchObject({ body: 'new-logo' });
    expect(stored.get('/icons/icon-192-0123abcd.png')).toBe('new-logo');

    // A name that does not change is asked of the server every time, so a replaced file wins
    // over the copy the install kept — the reason an installed app used to keep an old logo.
    network['/icons/icon-192-de601604.png'] = page('replaced-logo');
    expect((await request('/icons/icon-192-de601604.png')).response.body).toBe('replaced-logo');
    expect((await request('/icons/icon-192-de601604.png')).response.body).toBe('replaced-logo');
    expect(asked.filter((path) => path === '/icons/icon-192-de601604.png')).toHaveLength(2);
    expect(stored.get('/icons/icon-192-de601604.png')).toBe('replaced-logo');

    network['/screenshots/desktop-wide.png'] = page('fresh-wide');
    expect((await request('/screenshots/desktop-wide.png')).response.body).toBe('fresh-wide');

    // Away from the network the kept copy still answers, so the app keeps working offline.
    network = { '*': 'down' };
    expect((await request('/icons/icon-192-de601604.png')).response).toMatchObject({ body: 'replaced-logo', fromCache: true });
    expect((await request('/screenshots/desktop-wide.png')).response).toMatchObject({ body: 'fresh-wide', fromCache: true });
  });

  it('supports SKIP_WAITING messages for immediate worker updates', () => {
    const before = skipCalls;
    listeners.message({ data: { type: 'SKIP_WAITING' } });
    expect(skipCalls).toBe(before + 1);
  });

  it('displays Web Push notifications with full detail and navigates cleanly on notification clicks', async () => {
    let pushWait;
    listeners.push({
      data: { json: () => ({ title: 'Grade returned', body: 'CS 101 Midterm', link: '/classes/c1/grades', tag: 'grades' }) },
      waitUntil: (p) => { pushWait = p; },
    });
    await pushWait;
    expect(shownNotifications).toEqual([
      {
        title: 'Grade returned',
        options: expect.objectContaining({
          body: 'CS 101 Midterm',
          badge: '/icons/badge-96-3d0b4bc5.png',
          tag: 'grades',
          renotify: true,
          data: { url: '/classes/c1/grades' },
        }),
      },
    ]);

    // Empty, null, plain-text, and nested payloads never throw or produce blank bodies.
    // If a sender omits its title, the event detail becomes the visible title instead of the app name.
    shownNotifications.length = 0;
    const longDetails = 'Important course details. '.repeat(20);
    for (const payload of [
      null,
      { json: () => null },
      { json: () => { throw new Error('not json'); }, text: () => 'Quiz opens in 10 minutes' },
      { json: () => ({ notification: { title: 'Notice', message: 'Class moved to Room 302', url: '/calendar' } }) },
      { json: () => ({ title: 'New module in CS 101' }) },
      { json: () => ({ data: { notification: { title: 'Nested grade', body: 'Biology final · 92%', tag: 'nested' }, link: '/grades' } }) },
      { json: () => ({ body: 'Attendance is open until 9:30 AM', link: '/attendance' }) },
      { json: () => ({ title: 'Discenda', body: 'Your Biology final grade is ready.' }) },
      { json: () => ({ title: 'Course update', body: longDetails, link: '/notifications' }) },
    ]) {
      let wait;
      listeners.push({ data: payload, waitUntil: (p) => { wait = p; } });
      await wait;
    }
    expect(shownNotifications).toHaveLength(9);
    for (const shown of shownNotifications) {
      expect(typeof shown.title).toBe('string');
      expect(shown.title.trim().length).toBeGreaterThan(0);
      expect(typeof shown.options.body).toBe('string');
      expect(shown.options.body.trim().length).toBeGreaterThan(0);
    }
    expect(shownNotifications[2].options.body).toBe('Quiz opens in 10 minutes');
    expect(shownNotifications[3].title).toBe('Notice');
    expect(shownNotifications[3].options.body).toBe('Class moved to Room 302');
    expect(shownNotifications[3].options.data.url).toBe('/calendar');
    expect(shownNotifications[5]).toMatchObject({ title: 'Nested grade', options: { body: 'Biology final · 92%', tag: 'nested', data: { url: '/grades' } } });
    expect(shownNotifications[6]).toMatchObject({ title: 'Attendance is open until 9:30 AM', options: { body: 'Attendance is open until 9:30 AM', data: { url: '/attendance' } } });
    expect(shownNotifications[7]).toMatchObject({ title: 'Your Biology final grade is ready.', options: { body: 'Your Biology final grade is ready.' } });
    expect(shownNotifications[8]).toMatchObject({ title: 'Course update', options: { body: longDetails.slice(0, 500), data: { url: '/notifications' } } });

    // Even when a browser rejects an optional option, the fallback keeps the event title and body.
    shownNotifications.length = 0;
    rejectNotificationOnce = true;
    let fallbackWait;
    listeners.push({
      data: { json: () => ({ title: 'Assignment returned', body: 'Lab 2: feedback is ready' }) },
      waitUntil: (p) => { fallbackWait = p; },
    });
    await fallbackWait;
    expect(shownNotifications[0]).toMatchObject({ title: 'Assignment returned', options: { body: 'Lab 2: feedback is ready' } });

    let clickWait;
    listeners.notificationclick({
      notification: { data: { url: '/classes/c1/grades' }, close: () => {} },
      waitUntil: (p) => { clickWait = p; },
    });
    await clickWait;
    expect(openedWindows).toEqual([`${ORIGIN}/classes/c1/grades`]);

    // Navigates and focuses an existing window client when available
    const calls = [];
    windowClients = [{
      url: `${ORIGIN}/dashboard`,
      navigate: async (url) => { calls.push(['navigate', url]); },
      focus: async () => { calls.push(['focus']); return true; },
    }];
    let existingClick;
    listeners.notificationclick({
      notification: { data: { url: '/messages?c=c1' }, close: () => {} },
      waitUntil: (p) => { existingClick = p; },
    });
    await existingClick;
    expect(calls).toEqual([['navigate', `${ORIGIN}/messages?c=c1`], ['focus']]);

    // Ignores cross-origin target URLs defensively
    openedWindows.length = 0;
    let crossClick;
    listeners.notificationclick({
      notification: { data: { url: 'https://evil.example/phish' }, close: () => {} },
      waitUntil: (p) => { crossClick = p; },
    });
    expect(crossClick).toBeUndefined();
    expect(openedWindows).toEqual([]);
  });
});
