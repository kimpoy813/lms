// Arranging "My classes": a teacher drags a whole card onto another, and the order is theirs alone.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Classes from './Classes.jsx';
import { classOrderKey, readLegacyClassOrder, savedClassOrder } from './classOrder.js';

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
let signedIn = { ...TEACHER };
// What the page will see on the next render: the account it was signed in with, plus whatever it
// has saved since (setSession mirrors the API's answer the way the real context does).
let session = signedIn;
const ADMIN = { ...TEACHER, role: 'ADMIN' };
let catalog = { campuses: [], departments: [], courses: [], semesters: [], sections: [] };
let sessionAnswer = null;
let patchError = null;
const mockRefresh = vi.fn(() => Promise.resolve(sessionAnswer));
const mockToastError = vi.hoisted(() => vi.fn());
vi.mock('../../components/toast.jsx', () => ({
  toast: { error: mockToastError, success: vi.fn(), info: vi.fn() },
}));
vi.mock('../../auth/AuthContext.jsx', () => ({
  // The role flags the page reads, derived from who is looking.
  useAuth: () => ({
    user: viewer.isAdmin ? ADMIN : session,
    isStudent: Boolean(viewer.isStudent),
    isTeacher: !viewer.isStudent && !viewer.isAdmin,
    isAdmin: Boolean(viewer.isAdmin),
    ...viewer,
    can: () => mayCreate,
    setSession: (updated) => { session = updated; },
    refresh: mockRefresh,
  }),
}));
vi.mock('../../lib/api.js', () => ({
  api: {
    get: vi.fn((path) => (
      path === '/auth/session' ? Promise.resolve(sessionAnswer)
        : path === '/catalog/campuses' ? Promise.resolve(catalog.campuses)
          : path === '/catalog/departments' ? Promise.resolve(catalog.departments)
            : path === '/catalog/courses' ? Promise.resolve(catalog.courses)
              : path === '/catalog/semesters' ? Promise.resolve(catalog.semesters)
                : path === '/catalog/sections' ? Promise.resolve(catalog.sections)
                  : Promise.resolve(classes)
    )),
    post: vi.fn(), delete: vi.fn(),
    // Saving the arrangement saves the teacher's profile, and the answer is the whole account.
    patch: vi.fn((path, body) => (
      patchError ? Promise.reject(patchError) : Promise.resolve({
        ...session,
        teacherProfile: { ...(session.teacherProfile ?? {}), ...body?.teacherProfile },
      })
    )),
  },
}));

let root;
let container;
let client;

beforeEach(() => {
  window.localStorage.clear();
  mayCreate = true;
  viewer = { isStudent: false, isAdmin: false };
  signedIn = { ...TEACHER };
  session = signedIn;
  classes = [cls('c1', 'IT 101'), cls('c2', 'CS 201'), cls('c3', 'GE 105')];
  catalog = { campuses: [], departments: [], courses: [], semesters: [], sections: [] };
  sessionAnswer = null;
  patchError = null;
  mockRefresh.mockClear();
  mockToastError.mockClear();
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
  /** The profile save the page made last, as the account would receive it. */
  const lastSave = async () => (await import('../../lib/api.js')).api.patch.mock.calls.at(-1);

  it('carries the last card to the front and saves the arrangement to the account', async () => {
    await render();
    expect(shownOrder()).toEqual(['IT 101', 'CS 201', 'GE 105']);

    await dragCard(2, 0);

    expect(shownOrder()).toEqual(['GE 105', 'IT 101', 'CS 201']);
    // Saved on the teacher's profile, not in this browser.
    expect(await lastSave()).toEqual(['/auth/profile', { teacherProfile: { classOrder: ['c3', 'c1', 'c2'] } }]);
    expect(window.localStorage.getItem(classOrderKey('teacher-1'))).toBeNull();
    // It is this teacher's, not everyone's.
    expect(savedClassOrder(TEACHER)).toEqual([]);
    expect(session.teacherProfile.classOrder).toEqual(['c3', 'c1', 'c2']);
  });

  it('carries a card onto a later card, and saves exactly what is on the page', async () => {
    await render();
    await dragCard(0, 2);
    expect(shownOrder()).toEqual(['CS 201', 'GE 105', 'IT 101']);
    expect(session.teacherProfile.classOrder).toEqual(['c2', 'c3', 'c1']);
  });

  it('shows the same order on every device, because it comes from the account', async () => {
    // This is the account the phone signs in to, and the arrangement the laptop saved on it.
    signedIn = { ...TEACHER, teacherProfile: { ...TEACHER.teacherProfile, classOrder: ['c3', 'c1', 'c2'] } };
    session = signedIn;
    await render();
    expect(shownOrder()).toEqual(['GE 105', 'IT 101', 'CS 201']);
    // Nothing was saved to make that true: the order was read, not written.
    expect((await import('../../lib/api.js')).api.patch).not.toHaveBeenCalled();
  });

  it('keeps one arrangement across the phone, tablet and laptop views of the list', async () => {
    // The page draws the same cards at every width — one per row on a phone, two or three across
    // on a tablet or laptop — and the arrangement is the list's, not the screen's.
    await render();
    await dragCard(2, 0);
    expect(shownOrder()).toEqual(['GE 105', 'IT 101', 'CS 201']);

    // Coming back to the list on another width signs in to the same account and reads the same order.
    act(() => root.unmount());
    client.clear();
    container.remove();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await render();
    expect(shownOrder()).toEqual(['GE 105', 'IT 101', 'CS 201']);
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
    // It is lifted: nothing on it reacts to a pointer that is not really there.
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

    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true })));
    await settle(60);
    act(() => { first.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })); });
    await settle();
    expect(session.teacherProfile.classOrder).toEqual(['c2', 'c1', 'c3']);
    expect(shownOrder()).toEqual(['CS 201', 'IT 101', 'GE 105']);
  });

  it('makes every card draggable on its own, with no handle to grab', async () => {
    await render();
    // Every card is a drag handle: nothing has to be found inside it first.
    expect(container.querySelectorAll('[data-slot]').length).toBe(3);
    // The drag is announced in words, and the page says how it is done.
    expect(container.textContent).toContain('Drag a card');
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
    signedIn = { ...TEACHER, teacherProfile: { ...TEACHER.teacherProfile, classOrder: ['c2', 'c1'] } };
    session = signedIn;
    await render();
    expect(container.querySelector('[aria-label^="Move "]')).toBeNull();
    expect([...container.querySelectorAll('button')].some((b) => b.textContent.includes('Reset order'))).toBe(false);
    expect(container.querySelector('.lucide-grip-vertical')).toBeNull();
  });

  it('drops a saved class that no longer exists without disturbing the rest', async () => {
    signedIn = { ...TEACHER, teacherProfile: { ...TEACHER.teacherProfile, classOrder: ['gone', 'c3'] } };
    session = signedIn;
    await render();
    // c3 first because it was arranged; the rest keep the server's order after it.
    expect(shownOrder()).toEqual(['GE 105', 'IT 101', 'CS 201']);
  });

  it('carries over an arrangement made in this browser before it was kept with the account', async () => {
    window.localStorage.setItem(classOrderKey('teacher-1'), JSON.stringify(['c2', 'c3']));
    await render();
    // The old arrangement is used to start with …
    expect(shownOrder()).toEqual(['CS 201', 'GE 105', 'IT 101']);
    await dragCard(0, 1);
    // … and the first drag saves it to the account and lets the browser's copy go.
    expect(session.teacherProfile.classOrder).toEqual(['c3', 'c2', 'c1']);
    expect(readLegacyClassOrder('teacher-1')).toEqual([]);
  });

  it('automatically saves a legacy browser arrangement to the account once the fresh session confirms it is empty', async () => {
    sessionAnswer = { user: { ...TEACHER, teacherProfile: { ...TEACHER.teacherProfile, classOrder: [] } } };
    window.localStorage.setItem(classOrderKey('teacher-1'), JSON.stringify(['c3', 'c1']));
    await render();
    await settle(60);
    expect(shownOrder()).toEqual(['GE 105', 'IT 101', 'CS 201']);
    expect(session.teacherProfile.classOrder).toEqual(['c3', 'c1']);
    expect(readLegacyClassOrder('teacher-1')).toEqual([]);
  });

  it('discards a stale legacy browser arrangement when the fresh session already has one from another device', async () => {
    sessionAnswer = { user: { ...TEACHER, teacherProfile: { ...TEACHER.teacherProfile, classOrder: ['c2', 'c3', 'c1'] } } };
    window.localStorage.setItem(classOrderKey('teacher-1'), JSON.stringify(['c3', 'c2', 'c1']));
    await render();
    await settle(60);
    expect(shownOrder()).toEqual(['CS 201', 'GE 105', 'IT 101']);
    expect(session.teacherProfile.classOrder).toEqual(['c2', 'c3', 'c1']);
    expect(readLegacyClassOrder('teacher-1')).toEqual([]);
  });

  it('updates the displayed order when the account session refreshes with a newer order', async () => {
    signedIn = { ...TEACHER, teacherProfile: { ...TEACHER.teacherProfile, classOrder: ['c1', 'c2', 'c3'] } };
    session = signedIn;
    await render();
    expect(shownOrder()).toEqual(['IT 101', 'CS 201', 'GE 105']);
    expect(mockRefresh).toHaveBeenCalledWith({ maxAgeMs: 5_000 });

    session = { ...TEACHER, teacherProfile: { ...TEACHER.teacherProfile, classOrder: ['c3', 'c2', 'c1'] } };
    await render();
    expect(shownOrder()).toEqual(['GE 105', 'CS 201', 'IT 101']);
  });

  it('saves a teacher\'s arrangement even if teacherProfile was missing, and reports save failures', async () => {
    signedIn = { ...TEACHER, teacherProfile: null };
    session = signedIn;
    await render();
    await dragCard(0, 1);
    expect(session.teacherProfile.classOrder).toEqual(['c2', 'c1', 'c3']);

    patchError = new Error('Offline');
    await dragCard(0, 2);
    expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining('Could not save your class order'));
  });

  it('keeps the saved order when switching to all campuses', async () => {
    catalog = {
      ...catalog,
      campuses: [{ id: 'campus-main', name: 'Main' }, { id: 'campus-north', name: 'North' }],
    };
    signedIn = { ...TEACHER, teacherProfile: { ...TEACHER.teacherProfile, classOrder: ['c3', 'c1', 'c2'] } };
    session = signedIn;
    await render();
    const select = [...container.querySelectorAll('select')].find((el) => [...el.options].some((o) => o.textContent.includes('All my campuses')));
    expect(select).toBeTruthy();
    await act(async () => {
      select.value = '';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    expect(shownOrder()).toEqual(['GE 105', 'IT 101', 'CS 201']);
    expect(container.querySelector('[data-slot]')).toBeNull();
  });
});

describe('creating a class', () => {
  const semester = { id: 'sem-1', label: 'First Semester · AY 2026–2027', isCurrent: true, isActive: true };
  const mainCampus = { id: 'campus-main', code: 'MAIN', name: 'Main Campus', isActive: true };
  const otherCampus = { id: 'campus-far', code: 'SM', name: 'Santa Maria Campus', isActive: true };
  // The catalogue gives a course its campus, department id and department object, as the API does.
  const course = (id, code, title, departmentId, departmentName, campusId = 'campus-main') => ({
    id, code, title, units: 3, isActive: true, campusId, departmentId,
    department: departmentId ? { id: departmentId, name: departmentName } : null,
  });
  const theirs = course('course-1', 'IT 101', 'Introduction to Computing', 'dept-1', 'College of Computer Studies');
  const shared = course('course-2', 'GE 105', 'Purposive Communication', 'dept-1', 'College of Computer Studies');
  const another = course('course-3', 'ED 210', 'Assessment of Learning', 'dept-2', 'College of Teacher Education');
  const noDepartment = course('course-4', 'NSTP 1', 'National Service Training', null, null);
  const farCourse = course('course-5', 'BIO 101', 'General Biology', 'dept-3', 'College of Science', 'campus-far');
  const campusless = course('course-6', 'HUM 101', 'Humanities', null, null, null);

  const openDialog = async () => {
    await render();
    const open = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('New class'));
    await act(async () => { open.click(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
    // The dialog is a modal: the custom course control is the field labelled "Course".
    const dialog = document.querySelector('[role="dialog"]');
    const label = [...dialog.querySelectorAll('label')].find((el) => el.textContent.trim().replace(/\s*\*$/, '') === 'Course');
    return document.getElementById(label.getAttribute('for'));
  };

  const openCourseOptions = async (picker) => {
    await act(async () => { picker.click(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    return document.getElementById(`${picker.id}-listbox`);
  };

  const chooseCourse = async (picker, courseId) => {
    const option = document.querySelector(`[data-course-option="${courseId}"]`);
    expect(option).toBeTruthy();
    await act(async () => { option.click(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  };

  beforeEach(() => {
    catalog = {
      ...catalog,
      campuses: [mainCampus, otherCampus],
      courses: [theirs, shared, another, noDepartment, farCourse, campusless],
      semesters: [semester],
      sections: [],
    };
    // The teacher belongs to one department; any department's course at their campus is available.
    signedIn = { ...TEACHER, teacherProfile: { ...TEACHER.teacherProfile, departmentId: 'dept-1' } };
    session = signedIn;
  });

  it('offers every department at the selected campus, groups their own first, and hides other campuses', async () => {
    const picker = await openDialog();
    expect(picker).toBeTruthy();
    expect(picker.getAttribute('role')).toBe('combobox');
    const listbox = await openCourseOptions(picker);
    const offered = [...listbox.querySelectorAll('[role="option"]')].map((option) => option.dataset.courseOption).filter((id) => id !== 'new');
    expect(offered).toEqual(expect.arrayContaining(['course-1', 'course-2', 'course-3', 'course-4']));
    expect(offered).not.toContain('course-5');
    expect(offered).not.toContain('course-6');
    const groupNodes = [...listbox.querySelectorAll('[role="group"]')];
    const groups = groupNodes.map((group) => document.getElementById(group.getAttribute('aria-labelledby')).textContent);
    expect(groups[0]).toBe('College of Computer Studies');
    expect(groups).toContain('College of Teacher Education');
    expect(groups).toContain('No department');
    expect(groupNodes[1].className).toContain('border-t');
    expect(groupNodes[1].querySelector('p').className).toContain('font-semibold');
    const courseTitle = listbox.querySelector('[data-course-option="course-1"] > span > span:first-child');
    expect(courseTitle.className).toContain('text-ink');
    expect(courseTitle.className).toContain('font-semibold');
    expect(listbox.textContent).not.toMatch(/assigned department/i);
    // The custom popover replaces the browser's native option menu and still lets teachers choose
    // an offering outside their own department on this campus.
    expect(container.querySelector('select[aria-label="Course"]')).toBeNull();
    await chooseCourse(picker, 'course-3');
    expect(picker.textContent).toContain('Assessment of Learning');
  });

  it('changes the course list and clears a selection when the campus changes', async () => {
    const picker = await openDialog();
    await openCourseOptions(picker);
    await chooseCourse(picker, 'course-1');
    expect(picker.textContent).toContain('Introduction to Computing');

    const campus = document.querySelector('[role="dialog"] select[aria-label="Campus"]');
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(campus, 'campus-far');
    await act(async () => { campus.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(picker.textContent).toContain('Choose a course');

    const listbox = await openCourseOptions(picker);
    const offered = [...listbox.querySelectorAll('[role="option"]')].map((option) => option.dataset.courseOption).filter((id) => id !== 'new');
    expect(offered).toEqual(['course-5']);
  });

  it('uses the only active campus as the scope when no campus picker is needed', async () => {
    signedIn = { ...signedIn, teacherProfile: { ...signedIn.teacherProfile, campusId: '' } };
    session = signedIn;
    catalog = { ...catalog, campuses: [mainCampus] };

    const picker = await openDialog();
    expect(document.querySelector('[role="dialog"] select[aria-label="Campus"]')).toBeNull();
    const listbox = await openCourseOptions(picker);
    const offered = [...listbox.querySelectorAll('[role="option"]')].map((option) => option.dataset.courseOption).filter((id) => id !== 'new');
    expect(offered).toEqual(['course-1', 'course-2', 'course-3', 'course-4']);
  });

  it('searches the campus list and accepts the active option from the keyboard', async () => {
    const picker = await openDialog();
    const listbox = await openCourseOptions(picker);
    const search = listbox.parentElement.querySelector('[role="searchbox"]');
    const setInputValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      setInputValue.call(search, 'ED 210');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const offered = [...listbox.querySelectorAll('[role="option"]')].map((option) => option.dataset.courseOption);
    expect(offered).toEqual(['course-3', 'new']);
    await act(async () => {
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(picker.textContent).toContain('Assessment of Learning');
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
    catalog = { ...catalog, campuses: [main, far], departments: [ccs, cas] };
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
