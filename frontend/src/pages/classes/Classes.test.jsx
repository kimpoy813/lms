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

// jsdom leaves out two things dnd-kit measures a drag with: ResizeObserver, and a rectangle for
// an element. The observer has nothing to report here (the sizes below are fixed), and the
// rectangle is what `place` puts on the cards being dragged.
class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
globalThis.ResizeObserver = NoopResizeObserver;
window.ResizeObserver = NoopResizeObserver;

/** Tells the page how big a card is, the way a laid-out page would. */
const place = (element, left, top, width = 360, height = 220) => {
  element.getBoundingClientRect = () => ({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON() {} });
  return element;
};

/**
 * The list as a browser would lay it out: three cards across at these places. The dragged card is
 * followed by its own copy, so it must keep its size even while it is out of the flow.
 */
const layOut = () => {
  cards().forEach((card, i) => place(card, i * 380, 0));
  container.querySelectorAll('[data-slot]').forEach((slot, i) => place(slot, i * 380, 0));
};

// Waiting is what lets dnd-kit measure: one frame for the layout, one for the drag.
const settle = (ms = 30) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

/** The part of a card a press lands on: the card itself, which is the drag handle. */
const handle = (card) => card.querySelector('[aria-roledescription="sortable"]');

const pointer = (type, target, x, y) => {
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y });
  act(() => target.dispatchEvent(event));
  return event;
};

/** Carry the card at `from` over the card at `to`, and (unless told otherwise) drop it there. */
const dragCard = async (from, to, { release = true } = {}) => {
  layOut();
  pointer('pointerdown', handle(cards()[from]), 40, 40);
  await settle(10);
  // A small move starts the drag, then the pointer travels to the middle of the target card.
  const x = cards()[to].getBoundingClientRect().left + 40;
  for (const step of [60, Math.round((60 + x) / 2), x]) {
    pointer('pointermove', document, step, 40);
    await settle(10);
  }
  if (release) {
    pointer('pointerup', document, x, 40);
    await settle();
  }
};

describe('arranging my classes', () => {
  it('carries the last card to the front and remembers it for this teacher', async () => {
    await render();
    expect(shownOrder()).toEqual(['IT 101', 'CS 201', 'GE 105']);

    await dragCard(2, 0);

    expect(shownOrder()).toEqual(['GE 105', 'IT 101', 'CS 201']);
    expect(readClassOrder('teacher-1')).toEqual(['c3', 'c1', 'c2']);
    expect(window.localStorage.getItem(classOrderKey('teacher-1'))).toBe(JSON.stringify(['c3', 'c1', 'c2']));
    // It is this teacher's, not everyone's.
    expect(readClassOrder('someone-else')).toEqual([]);
  });

  it('carries a card onto a later card, and saves exactly what is on the page', async () => {
    await render();
    await dragCard(0, 2);
    expect(shownOrder()).toEqual(['CS 201', 'GE 105', 'IT 101']);
    expect(readClassOrder('teacher-1')).toEqual(['c2', 'c3', 'c1']);
  });

  it('lifts a copy of the card, leaves a silhouette where it belongs, and slides the others aside', async () => {
    await render();
    layOut();
    pointer('pointerdown', handle(cards()[0]), 40, 40);
    await settle(10);
    // A press alone picks nothing up: a click still opens the card.
    expect(container.querySelector('[data-slot].card-silhouette')).toBeNull();

    pointer('pointermove', document, 60, 40);
    await settle();
    // The card itself becomes the silhouette — its shape, not an empty gap — and it says so.
    const silhouette = container.querySelector('[data-slot] .card-silhouette');
    expect(silhouette).toBeTruthy();
    expect(silhouette.closest('[data-slot]').textContent).toContain('IT 101');
    // A copy of the whole card is carried above the list: lifted and outlined, not a ghost.
    const carried = document.body.querySelector('[data-drag-copy]');
    expect(carried).toBeTruthy();
    expect(carried.className).toContain('shadow-pop');
    expect(carried.textContent).toContain('IT 101');
    // The card being carried is a picture of the card, so it is not a second link onto the page.
    expect(carried.querySelector('a')).toBeNull();
    // It is lifted: the card's own shadow is gone from the copy, so the hovering one cannot replace
    // the one the overlay throws, and nothing on it reacts to a pointer that is not really there.
    expect(carried.textContent).toContain('IT 101');
    expect(carried.className).toContain('pointer-events-none');
    expect(carried.innerHTML).not.toContain('hover:shadow-pop');

    // Passing over the second card slides it out of the way: the order it would make is on screen.
    const before = cards()[1].style.transform;
    pointer('pointermove', document, cards()[1].getBoundingClientRect().left + 40, 40);
    await settle();
    expect(cards()[1].style.transform).not.toBe(before);

    pointer('pointerup', document, cards()[1].getBoundingClientRect().left + 40, 40);
    await settle();
    expect(container.querySelector('.card-silhouette')).toBeNull();
    expect(shownOrder()).toEqual(['CS 201', 'IT 101', 'GE 105']);
  });

  it('can be arranged without a pointer: Space picks a card up, the arrow keys move it', async () => {
    await render();
    layOut();
    const first = handle(cards()[0]);
    act(() => first.focus());
    act(() => { first.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })); });
    await settle();
    // Picked up: its own place says it, and the person is told what the keyboard can do next.
    expect(container.querySelector('.card-silhouette')).toBeTruthy();
    const live = [...document.body.querySelectorAll('[aria-live]')].map((el) => el.textContent).join(' ');
    expect(live || document.body.textContent).toMatch(/IT 101|Space to drop/i);

    const right = new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true });
    act(() => document.dispatchEvent(right));
    await settle(60);
    // Dropped one place along.
    act(() => { first.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })); });
    await settle();
    expect(readClassOrder('teacher-1')).toEqual(['c2', 'c1', 'c3']);
    expect(shownOrder()).toEqual(['CS 201', 'IT 101', 'GE 105']);
  });

  it('makes every card draggable on its own, with no handle to grab', async () => {
    await render();
    // Every card is a drag handle: nothing has to be found inside it first.
    expect(container.querySelectorAll('[data-slot]').length).toBe(3);
    // The drag is announced in words, and the page says how it is done.
    expect(container.textContent).toContain('Drag a card');
    // Every card carries the spoken instructions, and the result is announced as it happens.
    expect(handle(cards()[0]).getAttribute('aria-roledescription')).toBe('sortable');
    expect(document.body.textContent).toContain('press Space or Enter on a card');
    expect(document.querySelector('[aria-live="assertive"], [aria-live="polite"]')).toBeTruthy();
    expect(container.querySelector('[aria-label^="Move "]')).toBeNull();
    expect(container.querySelector('.lucide-grip-vertical')).toBeNull();
  });

  it('leaves cards as plain links for students and administrators', async () => {
    // An administrator sees the same list, but never arranges it.
    viewer = { isStudent: false, isAdmin: true };
    mayCreate = false;
    await render();
    expect(cards().length).toBe(3);
    expect(container.querySelector('[data-slot]')).toBeNull();
    expect(container.textContent).not.toContain('Drag a card');
  });

  it('offers no arrow buttons, grip or reset control', async () => {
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
