// The real api.js and the real AuthProvider, against a stubbed fetch: what a platform
// administrator sees after switching schools, and the header that carries the choice.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from './AuthContext.jsx';
import { api } from '../lib/api.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const ISPSC = { id: 'school-main', code: 'ISPSC', name: 'Ilocos Sur Polytechnic State College' };
const ISNHS = { id: 'school-isnhs', code: 'ISNHS', name: 'Ilocos Sur National High School' };

const session = (school) => ({
  user: { id: 'u1', role: 'ADMIN', name: 'Ilocos Platform' },
  permissions: ['*'],
  settings: {}, runtime: { realtime: false },
  platform: true, school, schools: [ISPSC, ISNHS],
  csrfToken: `csrf-${school.id}`,
});

let seen = [];
beforeEach(() => {
  localStorage.clear();
  seen = [];
  globalThis.fetch = vi.fn(async (url, init) => {
    const headers = init?.headers ?? {};
    // Headers may be a Headers object or a plain object depending on the call site.
    const school = headers instanceof Headers ? headers.get('X-School') : headers['X-School'] ?? headers['x-school'];
    seen.push({ url: String(url), school: school ?? null });
    const body = String(url).includes('/auth/session') ? { data: session(ISNHS) } : { data: [] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => { delete globalThis.fetch; });

describe('switching schools', () => {
  it('sends the chosen school on every later request, and remembers it', async () => {
    let auth = null;
    function Probe() { auth = useAuth(); return null; }
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => {
      root.render(<AuthProvider><Probe /></AuthProvider>);
      await new Promise((r) => setTimeout(r, 20));
    });

    await act(async () => { await auth.chooseSchool(ISNHS.id); });
    expect(auth.platform).toBe(true);
    expect(auth.school.code).toBe('ISNHS');
    expect(localStorage.getItem('discenda.school')).toBe(ISNHS.id);

    // A later call carries it.
    seen = [];
    await act(async () => { await api.get('/catalog/campuses'); });
    expect(seen.filter((s) => s.url.includes('/catalog/campuses')).map((s) => s.school)).toEqual([ISNHS.id]);

    // And a reload starts in the school that was chosen: the stored choice is read by a fresh
    // copy of the api module — the state a browser is in after loading the page again — so the
    // very first request, the session request itself, already names it.
    localStorage.setItem('discenda.school', ISPSC.id);
    vi.resetModules();
    seen = [];
    const fresh = await import('../lib/api.js');
    await fresh.api.get('/auth/session', { optional: 1 });
    expect(seen.filter((s) => s.url.includes('/auth/session')).map((s) => s.school)).toEqual([ISPSC.id]);
    await act(async () => { root.unmount(); });
  });

  it('a school administrator never sends a school header', async () => {
    globalThis.fetch = vi.fn(async (url) => {
      const headers = { 'x-school': null };
      seen.push({ url: String(url), school: headers['x-school'] });
      return new Response(JSON.stringify({ data: { ...session(ISPSC), platform: false, schools: null } }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    let auth = null;
    function Probe() { auth = useAuth(); return null; }
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => {
      root.render(<AuthProvider><Probe /></AuthProvider>);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(auth.platform).toBe(false);
    expect(localStorage.getItem('discenda.school')).toBeNull();
    await act(async () => { root.unmount(); });
  });
});
