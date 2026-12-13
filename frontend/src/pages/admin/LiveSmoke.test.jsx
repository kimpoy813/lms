// A smoke render of the two new admin pages with the shapes the running API returns for ISPSC —
// the catalogue with its campuses, and the schools page with a school that has seven campuses.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminCatalog from './Catalog.jsx';
import AdminSchools from './Schools.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView ??= () => {};

const CAMPUSES = [
  ['c1', 'MAIN', 'ISPSC Main Campus', 'Main'],
  ['c2', 'STA-MARIA', 'ISPSC Santa Maria Campus', 'Santa Maria'],
  ['c3', 'NARVACAN', 'ISPSC Narvacan Campus', 'Narvacan'],
  ['c4', 'SANTIAGO', 'ISPSC Santiago Campus', 'Santiago'],
  ['c5', 'TAGUDIN', 'ISPSC Tagudin Campus', 'Tagudin'],
  ['c6', 'CANDON', 'ISPSC Candon City Campus', 'Candon City'],
  ['c7', 'CERVANTES', 'ISPSC Cervantes Campus', 'Cervantes'],
].map(([id, code, name, shortName]) => ({ id, code, name, shortName, isActive: true, departmentCount: 1, sectionCount: 1 }));

const { mockGet } = vi.hoisted(() => ({ mockGet: vi.fn() }));
vi.mock('../../auth/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: { id: 'a1', role: 'ADMIN', name: 'Andrea Villanueva' },
    isAdmin: true, isStudent: false, isTeacher: false, can: () => true,
    platform: false, school: { id: 'school-main', code: 'ISPSC', name: 'Ilocos Sur Polytechnic State College' },
    schools: [], settings: {}, chooseSchool: vi.fn(), refresh: vi.fn(),
  }),
}));
vi.mock('../../lib/api.js', () => ({
  api: { get: mockGet, post: vi.fn().mockResolvedValue({}), patch: vi.fn().mockResolvedValue({}), delete: vi.fn().mockResolvedValue({}), download: vi.fn().mockResolvedValue('x.xlsx') },
}));

function render(ui, entry = '/') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[entry]}>{ui}</MemoryRouter>
      </QueryClientProvider>,
    );
  });
  return { container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}

beforeEach(() => {
  mockGet.mockReset();
  mockGet.mockImplementation((path) => {
    if (path === '/catalog/campuses') return Promise.resolve(CAMPUSES);
    if (path === '/catalog/departments') return Promise.resolve([]);
    if (path === '/admin/schools') {
      return Promise.resolve({
        platform: false, canManage: false, defaultSchoolId: 'school-main',
        schools: [{
          id: 'school-main', code: 'ISPSC', name: 'Ilocos Sur Polytechnic State College', shortName: null, kind: 'COLLEGE',
          isActive: true, isDefault: true,
          counts: { users: 14, classes: 3, campuses: 7, departments: 3, sections: 4, courses: 4, students: 10 },
        }],
      });
    }
    if (path === '/admin/school-overview') {
      return Promise.resolve({
        school: { id: 'school-main', name: 'Ilocos Sur Polytechnic State College', code: 'ISPSC' },
        counts: { campuses: 7, departments: 3, sections: 4, courses: 4, students: 10, teachers: 3, classes: 3 },
        campuses: CAMPUSES,
        departments: [{ id: 'd1', code: 'CCS', name: 'College of Computer Studies', campus: { id: 'c1', name: 'ISPSC Main Campus' }, programCount: 2, teacherCount: 2, sectionCount: 3 }],
      });
    }
    return Promise.resolve([]);
  });
});

describe('the catalogue and schools pages, as the API serves them', () => {
  it('lists the seven ISPSC campuses on the catalogue page', async () => {
    const { container, unmount } = render(<AdminCatalog />, '/admin/catalog?tab=campuses');
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    const text = container.textContent;
    for (const { name } of CAMPUSES) expect(text).toContain(name);
    unmount();
  });

  it('shows the school, its seven campuses and its departments', async () => {
    const { container, unmount } = render(<AdminSchools />, '/admin/schools');
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    const text = container.textContent;
    expect(text).toContain('Ilocos Sur Polytechnic State College');
    expect(text).toContain('7 campuses');
    expect(text).toContain('College of Computer Studies');
    expect(text).toContain('ISPSC Main Campus');
    unmount();
  });
});
