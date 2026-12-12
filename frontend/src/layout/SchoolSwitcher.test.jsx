// The school switcher in the header: a platform administrator picks the school they work in; an
// administrator of one school only sees that school's name.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AppShell from './AppShell.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView ??= () => {};

const { auth, chosen } = vi.hoisted(() => ({ auth: { current: null }, chosen: vi.fn() }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => auth.current }));
vi.mock('../lib/api.js', () => ({
  api: { get: vi.fn().mockResolvedValue({ items: [], total: 0 }), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

const base = {
  user: { id: 'a1', role: 'ADMIN', firstName: 'Andrea', lastName: 'Villanueva', name: 'Andrea Villanueva' },
  isAdmin: true, isTeacher: false, isStudent: false, can: () => true, settings: {}, logout: vi.fn(),
  runtime: { realtime: false, push: false },
  chooseSchool: chosen, refresh: vi.fn(),
};

function render(ui) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/']}><AppShell /></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  return { container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}

beforeEach(() => { chosen.mockClear(); });

describe('the school switcher', () => {
  it('offers every school to a platform administrator and switches to the chosen one', async () => {
    auth.current = {
      ...base, platform: true,
      school: { id: 'school-main', code: 'ISPSC', name: 'Ilocos Sur Polytechnic State College', shortName: null },
      schools: [
        { id: 'school-main', code: 'ISPSC', name: 'Ilocos Sur Polytechnic State College', shortName: null },
        { id: 'school-isnhs', code: 'ISNHS', name: 'Ilocos Sur National High School', shortName: 'ISNHS' },
      ],
    };
    const { container, unmount } = render(<AppShell />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });

    const select = [...container.querySelectorAll('select')].find((el) => [...el.options].some((o) => o.value === 'school-isnhs'));
    expect(select).toBeTruthy();
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Ilocos Sur Polytechnic State College', 'Ilocos Sur National High School',
    ]);
    // The schools page is in the sidebar for them.
    expect(container.textContent).toContain('Schools');

    await act(async () => {
      select.value = 'school-isnhs';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(chosen).toHaveBeenCalledWith('school-isnhs');
    unmount();
  });

  it('shows a school administrator their school, and no school picker', async () => {
    auth.current = {
      ...base, platform: false,
      school: { id: 'school-main', code: 'ISPSC', name: 'Ilocos Sur Polytechnic State College', shortName: 'ISPSC' },
      schools: null,
    };
    const { container, unmount } = render(<AppShell />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(container.textContent).toContain('ISPSC');
    expect([...container.querySelectorAll('select')].some((el) => [...el.options].some((o) => o.value === 'school-main'))).toBe(false);
    // ... and no Schools page to visit.
    expect(container.textContent).not.toContain('Schools');
    unmount();
  });
});
