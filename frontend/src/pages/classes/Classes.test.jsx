// Arranging "My classes": a teacher drags a whole card onto another, and the order is theirs alone.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Classes from './Classes.jsx';
import { classOrderKey, readClassOrder } from './classOrder.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// The teacher works on Main Campus: their class list opens there without a choice being made.
const TEACHER = { id: 'teacher-1', firstName: 'Maria', lastName: 'Santos', role: 'TEACHER', teacherProfile: { campusId: 'campus-main' } };

const cls = (id, code) => ({
  id,
  status: 'ACTIVE',
  color: 'indigo',
  room: null,
  schedules: [],
  studentCount: 0,
  course: { id: `course-${id}`, code, title: `${code} title` },
  section: { id: `section-${id}`, name: 'A' },
  semester: { id: 'sem-1', name: 'First Semester', academicYear: { name: 'AY 2026–2027' } },
  teacher: { id: 'teacher-1', name: 'Maria Santos', avatarFileId: null },
});

let classes;
// Who is looking, and whether they may create classes — a teacher by default, who may.
let mayCreate = true;
let viewer = { isStudent: false, isAdmin: false };
const ADMIN = { ...TEACHER, role: 'ADMIN' };
vi.mock('../../auth/AuthContext.jsx', () => ({
  // The role flags the page reads, derived from who is looking.
  useAuth: () => ({
    user: viewer.isAdmin ? ADMIN : TEACHER,
    isStudent: Boolean(viewer.isStudent),
    isTeacher: !viewer.isStudent && !viewer.isAdmin,
    isAdmin: Boolean(viewer.isAdmin),
    ...viewer,
    can: () => mayCreate,
  }),
}));
// The catalogue lookups the campus and department filters need; a test sets `catalog` to add them.
let catalog = { campuses: [], departments: [] };
vi.mock('../../lib/api.js', () => ({
  api: {
    get: vi.fn((path) => (
      path === '/catalog/campuses' ? Promise.resolve(catalog.campuses)
        : path === '/catalog/departments' ? Promise.resolve(catalog.departments)
          : Promise.resolve(classes)
    )),
    post: vi.fn(), patch: vi.fn(), delete: vi.fn(),
  },
}));

let root;
let container;
let client;

beforeEach(() => {
  window.localStorage.clear();
  mayCreate = true;
  viewer = { isStudent: false, isAdmin: false };
  classes = [cls('c1', 'IT 101'), cls('c2', 'CS 201'), cls('c3', 'GE 105')];
  catalog = { campuses: [], departments: [] };
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  root = null;
  container = null;
});

const render = async () => {
  act(() => root.render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Classes />
      </MemoryRouter>
    </QueryClientProvider>,
  ));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
};

/** The course codes of the cards, in the order they appear on the page. */
const cards = () => [...container.querySelectorAll('ul.grid > li')];
const shownOrder = () => cards().map((li) => li.textContent.split(' ').slice(0, 2).join(' '));

/** A native drag event, as the browser delivers it. */
const drag = (element, type, extra = {}) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { dataTransfer: { effectAllowed: '', dropEffect: '', setData: () => {}, getData: () => '' }, ...extra });
  act(() => element.dispatchEvent(event));
  return event;
};

/** Drag the card at `from` and drop it on the card at `to`. */
const dragCard = (from, to) => {
  const source = cards()[from];
  drag(source, 'dragstart');
  drag(cards()[to], 'dragenter');
  const drop = drag(cards()[to], 'drop');
  drag(source, 'dragend');
  return drop;
};

describe('arranging my classes', () => {
  it('drags the last card to the front and remembers it for this teacher', async () => {
    await render();
    expect(shownOrder()).toEqual(['IT 101', 'CS 201', 'GE 105']);

    dragCard(2, 0);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

    expect(shownOrder()).toEqual(['GE 105', 'IT 101', 'CS 201']);
    expect(readClassOrder('teacher-1')).toEqual(['c3', 'c1', 'c2']);
    expect(window.localStorage.getItem(classOrderKey('teacher-1'))).toBe(JSON.stringify(['c3', 'c1', 'c2']));
    // It is this teacher's, not everyone's.
    expect(readClassOrder('someone-else')).toEqual([]);
  });

  it('moves a card onto a later card, and saves exactly what is on the page', async () => {
    await render();
    dragCard(0, 2);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(shownOrder()).toEqual(['CS 201', 'GE 105', 'IT 101']);
    expect(readClassOrder('teacher-1')).toEqual(['c2', 'c3', 'c1']);
  });

  it('shows which card a dragged card would land on', async () => {
    await render();
    const source = cards()[0];
    drag(source, 'dragstart');
    // Dragging dims the card it came from and outlines the one under the pointer.
    expect(source.className).toContain('opacity-40');
    drag(cards()[1], 'dragenter');
    expect(cards()[1].className).toContain('ring-2');
    expect(cards()[2].className).not.toContain('ring-2');
    drag(cards()[1], 'dragleave', { relatedTarget: document.body });
    expect(cards()[1].className).not.toContain('ring-2');
    drag(source, 'dragend');
    expect(cards()[0].className).not.toContain('opacity-40');
  });

  it('makes every card draggable on its own, with no handle to grab', async () => {
    await render();
    expect(cards().every((li) => li.draggable)).toBe(true);
    // Nothing inside the card has to be found first — no grip, no arrows.
    expect(container.querySelector('[aria-label^="Move "]')).toBeNull();
    expect(container.querySelector('.lucide-grip-vertical')).toBeNull();
  });

  it('leaves cards as plain links for students and administrators', async () => {
    // An administrator sees the same list, but never arranges it.
    viewer = { isStudent: false, isAdmin: true };
    mayCreate = false;
    await render();
    expect(cards().length).toBe(3);
    expect(cards().every((li) => li.draggable)).toBe(false);
  });

  it('offers no arrow buttons, grip or reset control any more', async () => {
    window.localStorage.setItem(classOrderKey('teacher-1'), JSON.stringify(['c2', 'c1']));
    await render();
    expect(container.querySelector('[aria-label^="Move "]')).toBeNull();
    expect([...container.querySelectorAll('button')].some((b) => b.textContent.includes('Reset order'))).toBe(false);
    expect(container.querySelector('.lucide-grip-vertical')).toBeNull();
  });

  it('drops a saved class that no longer exists without disturbing the rest', async () => {
    window.localStorage.setItem(classOrderKey('teacher-1'), JSON.stringify(['gone', 'c3']));
    await render();
    // c3 first because it was arranged; the rest keep the server's order after it.
    expect(shownOrder()).toEqual(['GE 105', 'IT 101', 'CS 201']);
  });
});

describe('filtering by campus and department', () => {
  const main = { id: 'campus-main', code: 'MAIN', name: 'Main Campus', shortName: 'Main', isActive: true };
  const far = { id: 'campus-far', code: 'SM', name: 'Santa Maria Campus', shortName: 'Santa Maria', isActive: true };
  const ccs = { id: 'dept-ccs', code: 'CCS', name: 'College of Computer Studies', campusId: 'campus-main', isActive: true };
  const cas = { id: 'dept-cas', code: 'CAS', name: 'College of Arts and Sciences', campusId: 'campus-main', isActive: true };

  const select = (label) => container.querySelector(`select[aria-label="${label}"]`);
  const choose = async (label, value) => {
    const control = select(label);
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(control, value);
    await act(async () => { control.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
  };
  // Every query the class list has made, newest last; the page re-queries as state settles.
  const classQueries = async () => (await import('../../lib/api.js')).api.get.mock.calls.filter(([path]) => path === '/classes').map(([, query]) => query);
  const lastQuery = async () => (await classQueries()).at(-1);

  beforeEach(() => {
    catalog = { campuses: [main, far], departments: [ccs, cas] };
  });

  it('opens a teacher on their own campus and lists what the server answers', async () => {
    await render();
    // The teacher's profile carries their campus: the list asks for it without a choice being made.
    expect((await classQueries()).some((q) => q.campusId === 'campus-main')).toBe(true);
    expect(select('Campus')).toBeTruthy();
    expect(select('Department')).toBeTruthy();
  });

  it('asks for another campus, or for all of them, when the teacher chooses', async () => {
    await render();
    await choose('Campus', 'campus-far');
    expect(await lastQuery()).toMatchObject({ campusId: 'campus-far' });
    // "All campuses" is an empty string: no campus is sent, and the server answers for the teacher.
    await choose('Campus', '');
    expect((await lastQuery()).campusId).toBeUndefined();
  });

  it('narrows the departments to the chosen campus, and clears a department from another one', async () => {
    await render();
    // Both colleges sit on Main, so the department filter is offered there.
    expect([...select('Department').options].map((o) => o.value)).toEqual(['', 'dept-ccs', 'dept-cas']);
    // Santa Maria has no college of its own in this catalogue: nothing left to choose, so the
    // picker goes away rather than offering an empty list.
    await choose('Campus', 'campus-far');
    expect(select('Department')).toBeNull();
    // Choosing a college is remembered long enough to be cleared when the campus changes.

    // A college of the chosen campus narrows to that campus's own departments.
    catalog = {
      campuses: [main, far],
      departments: [ccs, { id: 'dept-cte', code: 'CTE', name: 'College of Teacher Education', campusId: 'campus-far', isActive: true }],
    };
    // The catalogue is cached for a minute, so a changed catalogue is a fresh page.
    act(() => root.unmount());
    container.remove();
    client.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await render();
    await choose('Campus', 'campus-main');
    expect([...select('Department').options].map((o) => o.value)).toEqual(['', 'dept-ccs']);
    // Choosing a college does not survive a move to a campus it does not sit in.
    await choose('Department', 'dept-ccs');
    expect(await lastQuery()).toMatchObject({ departmentId: 'dept-ccs' });
    await choose('Campus', 'campus-far');
    expect((await lastQuery()).departmentId).toBeUndefined();
  });

  it('does not show the campus and department pickers to a student', async () => {
    viewer = { isStudent: true, isAdmin: false };
    mayCreate = false;
    await render();
    expect(select('Campus')).toBeNull();
    expect(select('Department')).toBeNull();
    expect((await lastQuery()).campusId).toBeUndefined();
  });

  it('says when a filter emptied the list, and offers to clear it', async () => {
    await render();
    classes = [];
    await choose('Campus', 'campus-far');
    expect(container.textContent).toContain('No classes match these filters');
    const clear = [...container.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Show all campuses');
    expect(clear).toBeTruthy();
    await act(async () => { clear.click(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
    expect((await lastQuery()).campusId).toBeUndefined();
  });
});
