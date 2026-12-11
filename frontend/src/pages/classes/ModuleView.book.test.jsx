import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api.js';
import Modules from './Modules.jsx';
import ModuleView, { bookPageIndexForLocation, canReadAsBook, canShowBookSpread, canShowModuleStudyCoach, initialBookLocation, makeBookPageMap, tableFitsItsColumn } from './ModuleView.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = vi.fn();

vi.mock('../../components/LazyEditor.jsx', () => ({
  default: ({ value, onChange, ariaLabel }) => (
    <textarea aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const { mockGet, mockPost, mockDelete, mockModuleSummary, mockModuleBook, mockLesson1, mockLesson2, mockClassContext } = vi.hoisted(() => {
  const summary = {
    id: 'mod-1',
    classId: 'cls-1',
    status: 'DRAFT',
    title: 'Module 1: Software Design & Architecture',
    description: 'A cohesive textbook module covering modularity, cohesion, and layering.',
    objectives: ['Explain high cohesion and low coupling', 'Design clean module boundaries'],
    lessonCount: 2,
    totalEstimatedMinutes: 65,
    completedLessons: 0,
    progressPercent: 0,
    locked: false,
    resources: [],
    lessons: [
      { id: 'les-1', moduleId: 'mod-1', title: 'Foundations of Modularity', kind: 'LESSON', status: 'DRAFT', position: 0, estimatedMinutes: 30, completed: false, locked: false },
      { id: 'les-2', moduleId: 'mod-1', title: 'Dependency Rules & Pitfalls', kind: 'SUMMARY', position: 1, estimatedMinutes: 35, completed: false, locked: true, prerequisiteLessonId: 'les-1' },
    ],
  };
  const book = {
    ...summary,
    aiStudyCoachEnabled: false,
    chapters: [
      {
        ...summary.lessons[0],
        chapterNumber: 1,
        objectives: ['Distinguish cohesion from coupling'],
        contentHtml: '<h3>1. Introduction</h3><p>Modularity breaks a system into understandable parts.</p><blockquote><p><strong>Key Concept:</strong> High cohesion keeps related logic together.</p></blockquote><table><caption>Key terms</caption><thead><tr><th>Term</th><th>Meaning</th></tr></thead><tbody><tr><td>Cohesion</td><td>How closely related the responsibilities of a module are.</td></tr></tbody></table>',
        visual: { title: 'From components to systems', description: 'Build the design in three steps.', steps: ['Group related responsibilities', 'Connect modules with clear interfaces', 'Verify the full system'] },
        selfCheck: { prompt: 'What supports high cohesion?', options: ['Related responsibilities in one module', 'Unrelated code in one module', 'Hidden dependencies'], correctIndex: 0, explanation: 'A module should keep closely related work together.' },
        resources: [],
        bookmarked: false,
        locked: false,
        lockedReason: null,
        highlights: [
          { id: 'hl-1', lessonId: 'les-1', quote: 'High cohesion keeps related logic together', context: '', note: 'Remember this for the quiz', colour: 'green', createdAt: '2026-11-20T09:00:00.000Z' },
        ],
      },
      {
        ...summary.lessons[1],
        chapterNumber: 2,
        objectives: [],
        contentHtml: null,
        resources: [],
        bookmarked: false,
        locked: true,
        lockedReason: 'Complete Chapter 1 (“Foundations of Modularity”) to unlock this chapter.',
      },
    ],
  };
  const lesson1 = {
    id: 'les-1',
    classId: 'cls-1',
    moduleId: 'mod-1',
    moduleTitle: summary.title,
    title: 'Foundations of Modularity',
    kind: 'LESSON',
    status: 'DRAFT',
    estimatedMinutes: 30,
    objectives: ['Distinguish cohesion from coupling'],
    contentHtml: '<h3>1. Introduction</h3><p>Modularity breaks a system into understandable parts.</p>',
    visual: { title: 'From components to systems', description: 'Build the design in three steps.', steps: ['Group related responsibilities', 'Connect modules with clear interfaces', 'Verify the full system'] },
    selfCheck: { prompt: 'What supports high cohesion?', options: ['Related responsibilities in one module', 'Unrelated code in one module', 'Hidden dependencies'], correctIndex: 0, explanation: 'A module should keep closely related work together.' },
    resources: [],
    previous: null,
    next: { id: 'les-2', title: 'Dependency Rules & Pitfalls', locked: true },
    completed: false,
    bookmarked: false,
    aiStudyCoachEnabled: false,
    highlights: [
      { id: 'hl-1', lessonId: 'les-1', quote: 'understandable parts', context: '', note: 'Remember this for the quiz', colour: 'green', createdAt: '2026-11-20T09:00:00.000Z' },
    ],
  };
  const lesson2 = {
    ...lesson1,
    id: 'les-2',
    title: 'Dependency Rules & Pitfalls',
    contentHtml: '<p>Dependencies should point toward stable abstractions.</p>',
    previous: { id: 'les-1', title: 'Foundations of Modularity' },
    next: null,
  };
  return {
    mockGet: vi.fn(),
    mockPost: vi.fn().mockResolvedValue({}),
    mockDelete: vi.fn().mockResolvedValue({}),
    mockModuleSummary: summary,
    mockModuleBook: book,
    mockLesson1: lesson1,
    mockLesson2: lesson2,
    mockClassContext: { canManage: false, user: { id: 'stu-1', role: 'STUDENT' } },
  };
});

vi.mock('../../auth/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: mockClassContext.user,
    isStudent: mockClassContext.user.role === 'STUDENT',
    isAdmin: mockClassContext.user.role === 'ADMIN',
    isTeacher: mockClassContext.user.role === 'TEACHER',
    can: () => false,
  }),
}));

vi.mock('./useClass.js', () => ({
  useClass: () => ({
    cls: { id: 'cls-1', status: 'ACTIVE', teacher: { id: 't-1' }, course: { code: 'CS101' }, section: { name: 'A' } },
    canManage: mockClassContext.canManage,
    isStudent: !mockClassContext.canManage,
    base: '/classes/cls-1',
  }),
  classLabel: (cls) => `${cls.course.code}${cls.section ? ` · ${cls.section.name}` : ''}`,
}));

vi.mock('../../lib/api.js', () => ({
  api: {
    get: mockGet,
    post: mockPost,
    delete: mockDelete,
    patch: vi.fn().mockResolvedValue({}),
    put: vi.fn().mockResolvedValue({}),
  },
  fileUrl: (id) => `/api/files/${id}`,
}));

const flush = () => act(async () => {
  await new Promise((r) => setTimeout(r, 20));
});

/**
 * Open the reading settings, the way a reader does, and return the panel.
 * The panel is behind a button rather than an always-rendered <details>, so nothing that asserts on
 * it can assume it is already in the document.
 */
async function openReadingSettings(container) {
  const toggle = container.querySelector('[data-testid="book-reader-settings-toggle"]');
  expect(toggle).not.toBeNull();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  act(() => toggle.click());
  await flush();
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  return container.querySelector('[aria-label="Reading display options"]');
}

function CurrentSearch() {
  return <output data-current-search>{useLocation().search}</output>;
}

// The reader offers two-page spreads on landscape screens only, so every test needs a shape:
// `setViewport(820)` on its own means a landscape tablet (820 x 600), not a portrait one.
function setViewport(width, height = 600) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
  window.dispatchEvent(new Event('resize'));
}

function setViewportWidth(width) {
  setViewport(width, 600);
}

function mockBookFlowLayout({ chapterStarts, endStart, chapterTopOffsets = {}, endTopOffset = 0, width = 800, height = 500, layout = 'single' }) {
  const originalWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth');
  const originalHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight');
  const originalBounds = Element.prototype.getBoundingClientRect;
  const originalRects = Element.prototype.getClientRects;
  Object.defineProperty(Element.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return this.matches?.('[data-testid="book-page-flow"]') ? width : originalWidth?.get?.call(this) ?? 0;
    },
  });
  Object.defineProperty(Element.prototype, 'clientHeight', {
    configurable: true,
    get() {
      return this.matches?.('[data-testid="book-page-flow"]') ? height : originalHeight?.get?.call(this) ?? 0;
    },
  });
  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    if (this.matches?.('[data-testid="book-page-flow"]')) return { left: 0, top: 0, width, height, right: width, bottom: height };
    return originalBounds.call(this);
  };
  Element.prototype.getClientRects = function getClientRects() {
    const chapterId = this.getAttribute?.('data-book-chapter-start');
    const column = chapterId ? chapterStarts[chapterId] : this.hasAttribute?.('data-book-end-start') ? endStart : null;
    if (column !== null && column !== undefined) {
      const activeLayout = this.closest?.('[data-reader-layout]')?.dataset.readerLayout ?? layout;
      const columnGap = activeLayout === 'two' ? 16 : 24;
      const columnWidth = activeLayout === 'two' ? (width - columnGap) / 2 : width;
      const flow = this.closest?.('.book-page-flow');
      const left = column * (columnWidth + columnGap) - (flow?.scrollLeft ?? 0);
      const top = chapterId ? chapterTopOffsets[chapterId] ?? 0 : endTopOffset;
      return [{ left, top, width: columnWidth, height }];
    }
    return originalRects.call(this);
  };

  return () => {
    if (originalWidth) Object.defineProperty(Element.prototype, 'clientWidth', originalWidth);
    else delete Element.prototype.clientWidth;
    if (originalHeight) Object.defineProperty(Element.prototype, 'clientHeight', originalHeight);
    else delete Element.prototype.clientHeight;
    Element.prototype.getBoundingClientRect = originalBounds;
    Element.prototype.getClientRects = originalRects;
  };
}

function renderAt(path) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <>
            <CurrentSearch />
            <Routes>
              <Route path="/classes/:classId/modules" element={<Modules />} />
              <Route path="/classes/:classId/modules/:moduleId" element={<ModuleView />} />
            </Routes>
          </>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function dispatchTouch(target, type, { x, y }) {
  const touch = { identifier: 1, clientX: x, clientY: y };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    touches: { value: type === 'touchend' ? [] : [touch] },
    changedTouches: { value: [touch] },
  });
  target.dispatchEvent(event);
}

// A reader on a laptop page: choose "Two pages" the way a reader does, so a move of the book happens
// in a spread. Returns the reader, the spread, and the way to move a page.
async function openTwoPageBook({ chapterStarts = { 'les-1': 1, 'les-2': 2 }, endStart = 3 } = {}) {
  setViewport(1400, 900);
  const restoreLayout = mockBookFlowLayout({ chapterStarts, endStart });
  const view = renderAt('/classes/cls-1/modules/mod-1?view=book');
  await act(async () => {
    await vi.waitFor(() => expect(view.container.querySelector('[data-book-reader]')).not.toBeNull());
  });
  const layout = (await openReadingSettings(view.container)).querySelector('[role="radiogroup"][aria-label="Book page layout"]');
  const twoPages = [...layout.querySelectorAll('[role="radio"]')].find((button) => button.textContent.trim() === 'Two pages');
  act(() => twoPages.click());
  await flush();
  return {
    ...view,
    restoreLayout,
    spread: view.container.querySelector('[data-testid="book-page-spread"]'),
    flow: view.container.querySelector('[data-testid="book-page-flow"]'),
    turn: (key = 'ArrowRight') => act(() => {
      view.container.querySelector('[data-book-reader]').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }),
  };
}

describe('Module book-like reader & outline CTA', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setViewport(1024, 768);
    // jsdom has no matchMedia and never animates a scroll; the turn asks for reduced motion and for a
    // smooth scroll, so both are stubbed here to describe an ordinary reader.
    window.matchMedia = window.matchMedia ?? (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    mockClassContext.canManage = false;
    mockClassContext.user = { id: 'stu-1', role: 'STUDENT' };
    mockGet.mockImplementation(async (url) => {
      if (url === '/classes/cls-1/modules') return [mockModuleSummary];
      if (url === '/classes/cls-1/gradebook/categories' || url === '/rubrics') return [];
      if (url === '/modules/mod-1') return mockModuleSummary;
      if (url === '/modules/mod-1/book') return mockModuleBook;
      if (url === '/lessons/les-1') return mockLesson1;
      if (url === '/lessons/les-2') return mockLesson2;
      throw new Error(`Unexpected GET ${url}`);
    });
    mockPost.mockClear();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it.each([
    ['chapter', 'les-1', true, false],
    ['chapter', 'les-2', true, true],
    ['chapter', 'les-2', false, false],
    ['book', 'les-1', true, false],
    ['book', 'end', true, true],
    ['book', 'end', false, false],
    ['chapter', 'les-2', true, true, false],
    ['book', 'end', true, true, false],
  ])('shows module coach only at the end: %s / %s / completed=%s', async (viewMode, position, completed, visible, enabled = true) => {
    const lessons = mockModuleSummary.lessons.map((lesson) => ({ ...lesson, completed, locked: false }));
    const summary = { ...mockModuleSummary, lessons };
    const book = { ...mockModuleBook, aiStudyCoachEnabled: enabled,
      chapters: mockModuleBook.chapters.map((chapter) => ({ ...chapter, completed, locked: false })),
    };
    const originalGet = mockGet.getMockImplementation();
    mockGet.mockImplementation(async (url) => {
      if (url === '/modules/mod-1') return summary;
      if (url === '/modules/mod-1/book') return book;
      if (url === '/lessons/les-1' || url === '/lessons/les-2') return {
        ...(url.endsWith('les-1') ? mockLesson1 : mockLesson2),
        aiStudyCoachEnabled: enabled, studyCoachReady: completed, completed,
      };
      return originalGet(url);
    });
    const query = viewMode === 'book' ? `view=book&${position === 'end' ? 'end=1' : `chapter=${position}`}` : `lesson=${position}`;
    const view = renderAt(`/classes/cls-1/modules/mod-1?${query}`);
    try {
      await flush();
      await flush();
      const coach = view.container.querySelector('[aria-label="Module Study Coach"]');
      expect(Boolean(coach)).toBe(visible);
      if (visible && !enabled) expect(coach.textContent).toContain('Ask your teacher to enable');
      if (coach && viewMode === 'chapter') {
        const navigation = view.container.querySelector('[aria-label="Chapter navigation"]');
        expect(navigation.compareDocumentPosition(coach) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
    } finally { view.unmount(); }
  });

  it('lets Study Coach gestures pass through without turning the immersive book', async () => {
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ font: 'serif', size: 'md', focus: true, layout: 'single' }));
    const originalGet = mockGet.getMockImplementation();
    mockGet.mockImplementation(async (url) => {
      if (url === '/modules/mod-1/book') return { ...mockModuleBook, aiStudyCoachEnabled: true,
        chapters: mockModuleBook.chapters.map((chapter) => ({ ...chapter, completed: true, locked: false })),
      };
      return originalGet(url);
    });
    const view = renderAt('/classes/cls-1/modules/mod-1?view=book&end=1');
    try {
      await flush();
      await flush();
      const coach = view.container.querySelector('[data-study-coach]');
      expect(coach).not.toBeNull();
      expect(view.container.querySelector('[data-reader-immersive="true"]')).not.toBeNull();
      const search = view.container.querySelector('[data-current-search]').textContent;
      const open = [...coach.querySelectorAll('button')].find((button) => button.textContent === 'Review this module');
      await act(async () => open.click());
      for (const deltaY of [160, -160]) {
        const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY });
        act(() => coach.dispatchEvent(wheel));
        expect(wheel.defaultPrevented).toBe(false);
      }
      const horizontal = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: -120 });
      act(() => coach.dispatchEvent(horizontal));
      expect(horizontal.defaultPrevented).toBe(false);
      act(() => coach.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })));
      act(() => {
        dispatchTouch(coach, 'touchstart', { x: 100, y: 150 });
        dispatchTouch(coach, 'touchend', { x: 240, y: 155 });
      });
      await flush();
      expect(view.container.querySelector('[data-current-search]').textContent).toBe(search);
    } finally { view.unmount(); }
  });

  it('offers a direct "Read as book" action on the modules list with chapter duration', async () => {
    const { container, unmount } = renderAt('/classes/cls-1/modules');
    await flush();

    expect(container.textContent).toContain('Module 1: Software Design & Architecture');
    expect(container.textContent).toContain('2 chapters');
    expect(container.textContent).toContain('1h 5m');
    const bookLinks = [...container.querySelectorAll('a')].filter((a) => a.getAttribute('href')?.includes('view=book'));
    expect(bookLinks.length).toBeGreaterThanOrEqual(1);
    expect(container.textContent).toContain('Read as book');

    unmount();
  });

  it('does not offer the book from the modules list on a phone that cannot paint it', async () => {
    setViewport(390, 800);
    const { container, unmount } = renderAt('/classes/cls-1/modules');
    await flush();

    // The module is still listed, and still opens; it just opens as chapters, so there is no book to
    // promise. A button here would take the reader to a view the reader has decided not to paint.
    expect(container.textContent).toContain('Module 1: Software Design & Architecture');
    expect(container.textContent).not.toContain('Read as book');
    expect([...container.querySelectorAll('a')].filter((a) => a.getAttribute('href')?.includes('view=book'))).toHaveLength(0);

    unmount();
  });

  it('offers expandable mobile progress cards while preserving the desktop comparison matrix', async () => {
    setViewport(390, 800);
    mockClassContext.canManage = true;
    mockClassContext.user = { id: 'teacher-1', role: 'TEACHER' };
    mockGet.mockImplementation(async (url) => {
      if (url === '/classes/cls-1/modules') return [mockModuleSummary];
      if (url === '/classes/cls-1/modules-progress') return {
        modules: [
          { id: 'mod-1', title: 'Module 1: Software Design & Architecture', lessonCount: 2 },
          { id: 'mod-2', title: 'Module 2: Data Structures', lessonCount: 3 },
          { id: 'mod-empty', title: 'Upcoming module', lessonCount: 0 },
        ],
        totalLessons: 5,
        students: [{ id: 'stu-1', name: 'Avery Student', percent: 40, modules: { 'mod-1': 2, 'mod-2': 0 } }],
      };
      throw new Error(`Unexpected GET ${url}`);
    });

    const { container, unmount } = renderAt('/classes/cls-1/modules');
    await flush();
    const openProgress = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Student progress'));
    expect(openProgress).toBeTruthy();
    act(() => openProgress.click());
    await flush();

    const tableScroller = document.body.querySelector('[role="region"][aria-label^="Student progress by module"]');
    expect(tableScroller).not.toBeNull();
    expect(tableScroller.tabIndex).toBe(0);
    expect(tableScroller.className).toContain('overflow-x-auto');
    expect(tableScroller.className).toContain('max-h-[65dvh]');
    expect(tableScroller.querySelector('thead th').className).toContain('sticky');
    expect(tableScroller.querySelector('tbody td').className).toContain('sticky');
    expect(tableScroller.textContent).toContain('Module 1: Software Design & Architecture');
    expect(tableScroller.textContent).toContain('Avery Student');

    expect(tableScroller.parentElement.className).toBe('hidden sm:block');
    const cards = document.body.querySelector('section[aria-label="Student progress cards"]');
    expect(cards.className).toContain('sm:hidden');
    expect(cards.textContent).toContain('1 student');
    expect(cards.textContent).toContain('5 published lessons');
    const student = cards.querySelector('details');
    expect(student.open).toBe(false);
    expect(student.querySelector('summary').textContent).toContain('Avery Student');
    expect(student.querySelector('summary').textContent).toContain('40%');
    expect(student.querySelector('summary').textContent).toContain('In progress');
    act(() => student.querySelector('summary').click());
    expect(student.open).toBe(true);
    expect(student.querySelector('ul').textContent).toContain('2/2');
    expect(student.querySelector('ul').textContent).toContain('0/3');
    expect(student.querySelector('ul').textContent).toContain('No published lessons');
    expect(student.querySelector('[aria-label="Avery Student overall progress"]').getAttribute('aria-valuenow')).toBe('40');
    expect(student.querySelector('[aria-label="Avery Student: Upcoming module, 0 of 0 lessons completed"]').getAttribute('aria-valuenow')).toBe('0');

    unmount();
  });

  it('enters and exits browser fullscreen for the lesson reader', async () => {
    const originalRequest = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'requestFullscreen');
    const originalExit = Object.getOwnPropertyDescriptor(document, 'exitFullscreen');
    const originalFullscreenElement = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
    const requestFullscreen = vi.fn(function request() {
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: this });
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    });
    const exitFullscreen = vi.fn(() => {
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    });
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', { configurable: true, value: requestFullscreen });
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreen });

    let view;
    try {
      view = renderAt('/classes/cls-1/modules/mod-1?lesson=les-1');
      await flush();

      await openReadingSettings(view.container);
      let toggle = [...view.container.querySelectorAll('button')].find((button) => button.textContent.includes('Full screen'));
      expect(toggle).toBeTruthy();
      act(() => toggle.click());
      await flush();
      expect(requestFullscreen).toHaveBeenCalledTimes(1);
      expect(document.fullscreenElement).toBe(view.container.querySelector('[data-module-reader]'));
      expect(view.container.querySelector('[data-module-reader]').className).toContain('bg-canvas');
      expect([...view.container.querySelectorAll('button')].some((button) => button.textContent.includes('Exit full screen'))).toBe(true);

      toggle = [...view.container.querySelectorAll('button')].find((button) => button.textContent.includes('Exit full screen'));
      act(() => toggle.click());
      await flush();
      expect(exitFullscreen).toHaveBeenCalledTimes(1);
      expect([...view.container.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Full screen')).toBe(true);
    } finally {
      view?.unmount();
      if (originalRequest) Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', originalRequest);
      else delete HTMLElement.prototype.requestFullscreen;
      if (originalExit) Object.defineProperty(document, 'exitFullscreen', originalExit);
      else delete document.exitFullscreen;
      if (originalFullscreenElement) Object.defineProperty(document, 'fullscreenElement', originalFullscreenElement);
      else delete document.fullscreenElement;
    }
  });

  it('offers lesson-linked assignment and quiz composers plus a content-based assignment draft', async () => {
    mockClassContext.canManage = true;
    mockClassContext.user = { id: 'teacher-1', role: 'TEACHER' };
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?lesson=les-1');
    await act(async () => {
      await vi.waitFor(() => expect(container.textContent).toContain('Draft — hidden from students'));
    });
    expect(container.querySelector('select[aria-label="Choose a chapter"]')).not.toBeNull();
    // The settings are a panel of labelled groups, not one row of unlabelled chips.
    expect((await openReadingSettings(container)).className).toContain('reading-settings');
    expect(container.querySelector('button[aria-label="More lesson actions"]')).not.toBeNull();

    const openAssignment = [...container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'New assignment');
    expect(openAssignment).toBeTruthy();
    act(() => openAssignment.click());
    await flush();

    let dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const moduleLabel = [...dialog.querySelectorAll('label')].find((label) => label.textContent.includes('Module'));
    const lessonLabel = [...dialog.querySelectorAll('label')].find((label) => label.textContent.includes('Lesson'));
    expect(document.getElementById(moduleLabel.htmlFor).value).toBe('mod-1');
    expect(document.getElementById(lessonLabel.htmlFor).value).toBe('les-1');
    act(() => [...dialog.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Cancel').click());
    await flush();

    const openQuiz = [...container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Create quiz');
    expect(openQuiz).toBeTruthy();
    act(() => openQuiz.click());
    await flush();

    dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain('New quiz');
    const quizModuleLabel = [...dialog.querySelectorAll('label')].find((label) => label.textContent.includes('Module'));
    const quizLessonLabel = [...dialog.querySelectorAll('label')].find((label) => label.textContent.includes('Lesson'));
    expect(document.getElementById(quizModuleLabel.htmlFor).value).toBe('mod-1');
    expect(document.getElementById(quizLessonLabel.htmlFor).value).toBe('les-1');
    act(() => [...dialog.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Cancel').click());
    await flush();

    const createDraft = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Create assignment draft'));
    expect(createDraft).toBeTruthy();
    act(() => createDraft.click());
    await flush();
    dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain('Create an assignment from this lesson');
    const titleLabel = [...dialog.querySelectorAll('label')].find((label) => label.textContent.includes('Assignment title'));
    expect(document.getElementById(titleLabel.htmlFor).value).toBe('Foundations of Modularity');
    expect(dialog.querySelector('[aria-label="Assignment instructions"]').value).toBe(mockLesson1.contentHtml);

    unmount();
  });

  it('keeps the active book chapter in the URL and offers a saved resume point from the cover', async () => {
    const start = renderAt('/classes/cls-1/modules/mod-1?lesson=les-1');
    await flush();

    const bookMode = [...start.container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Read as book');
    expect(bookMode).toBeTruthy();
    act(() => bookMode.click());
    await flush();

    let pageNavigation = start.container.querySelector('nav[aria-label="Book page navigation"]');
    expect(pageNavigation.textContent).toContain('Page 2 of 4');
    expect(start.container.querySelector('[data-current-search]').textContent).toContain('chapter=les-1');
    const reader = start.container.querySelector('[data-book-reader]');
    act(() => reader.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })));
    pageNavigation = start.container.querySelector('nav[aria-label="Book page navigation"]');
    expect(pageNavigation.textContent).toContain('Page 3 of 4');
    expect(start.container.querySelector('[data-current-search]').textContent).toContain('chapter=les-2');
    start.unmount();

    const resumed = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await flush();
    expect(resumed.container.textContent).toContain('Continue where you left off');
    const continueButton = [...resumed.container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Continue reading');
    expect(continueButton).toBeTruthy();
    act(() => continueButton.click());
    await flush();
    expect(resumed.container.querySelector('nav[aria-label="Book page navigation"]').textContent).toContain('Page 3 of 4');
    expect(resumed.container.querySelector('[data-current-search]').textContent).toContain('chapter=les-2');
    resumed.unmount();
  });

  it('maps measured page columns to chapter ranges and reads intra-chapter deep links', () => {
    const chapters = [{ id: 'long-chapter' }, { id: 'next-chapter' }];
    const pages = makeBookPageMap(chapters, [1, 4], 5);

    expect(pages).toEqual([
      { type: 'cover', page: 0 },
      { type: 'chapter', chapterId: 'long-chapter', page: 0 },
      { type: 'chapter', chapterId: 'long-chapter', page: 1 },
      { type: 'chapter', chapterId: 'long-chapter', page: 2 },
      { type: 'chapter', chapterId: 'next-chapter', page: 0 },
      { type: 'end' },
    ]);

    const deepLink = initialBookLocation(new URLSearchParams('view=book&chapter=long-chapter&page=3'), chapters);
    expect(deepLink).toEqual({ type: 'chapter', chapterId: 'long-chapter', page: 2 });
    expect(bookPageIndexForLocation(pages, deepLink)).toBe(3);
    expect(bookPageIndexForLocation(pages, { type: 'chapter', chapterId: 'next-chapter', page: 0 })).toBe(4);
  });

  it('does not force a break when chapters already start at column tops in a two-page spread', async () => {
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ font: 'serif', size: 'md', focus: false, layout: 'two' }));
    const restoreLayout = mockBookFlowLayout({
      chapterStarts: { 'les-1': 1, 'les-2': 4 },
      endStart: 5,
      chapterTopOffsets: { 'les-1': 0, 'les-2': 0 },
      layout: 'two',
    });
    let view;
    try {
      view = renderAt('/classes/cls-1/modules/mod-1?view=book');
      await flush();

      expect(view.container.querySelector('#chapter-les-1').style.breakBefore).toBe('auto');
      expect(view.container.querySelector('#chapter-les-2').style.breakBefore).toBe('auto');
      expect(view.container.querySelector('[data-book-end-start]').style.breakBefore).toBe('auto');
      expect(view.container.querySelector('nav[aria-label="Book page navigation"]').textContent).toContain('Pages 1–2 of 6');
    } finally {
      view?.unmount();
      restoreLayout();
    }
  });

  it('moves a two-page chapter past visible text when it starts mid-column', async () => {
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ font: 'serif', size: 'md', focus: false, layout: 'two' }));
    const rangePrototype = Object.getPrototypeOf(document.createRange());
    const originalRangeRects = Object.getOwnPropertyDescriptor(rangePrototype, 'getClientRects');
    Object.defineProperty(rangePrototype, 'getClientRects', {
      configurable: true,
      value: () => [{ left: 4 * 408 + 8, top: 80, right: 4 * 408 + 128, bottom: 98, width: 120, height: 18 }],
    });
    const restoreLayout = mockBookFlowLayout({
      chapterStarts: { 'les-1': 1, 'les-2': 4 },
      endStart: 5,
      chapterTopOffsets: { 'les-1': 80, 'les-2': 80 },
      layout: 'two',
    });
    let view;
    try {
      view = renderAt('/classes/cls-1/modules/mod-1?view=book');
      // Wait for the chapter to be drawn, rather than assuming one flush is enough on a slower
      // machine; the break it is checked for is set once the reader has measured the flow.
      await act(async () => {
        await vi.waitFor(() => expect(view.container.querySelector('#chapter-les-2')).not.toBeNull());
      });

      expect(view.container.querySelector('#chapter-les-2').style.breakBefore).toBe('column');
    } finally {
      view?.unmount();
      restoreLayout();
      if (originalRangeRects) Object.defineProperty(rangePrototype, 'getClientRects', originalRangeRects);
      else delete rangePrototype.getClientRects;
    }
  });

  it('moves a repeated-column chapter past visible text in a two-page spread', async () => {
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ font: 'serif', size: 'md', focus: false, layout: 'two' }));
    const rangePrototype = Object.getPrototypeOf(document.createRange());
    const originalRangeRects = Object.getOwnPropertyDescriptor(rangePrototype, 'getClientRects');
    Object.defineProperty(rangePrototype, 'getClientRects', {
      configurable: true,
      value: () => [{ left: 1 * 408 + 8, top: 80, right: 1 * 408 + 128, bottom: 98, width: 120, height: 18 }],
    });
    const restoreLayout = mockBookFlowLayout({
      chapterStarts: { 'les-1': 1, 'les-2': 1 },
      endStart: 2,
      chapterTopOffsets: { 'les-1': 80, 'les-2': 80 },
      layout: 'two',
    });
    let view;
    try {
      view = renderAt('/classes/cls-1/modules/mod-1?view=book');
      // Wait for the chapter to be drawn, rather than assuming one flush is enough on a slower
      // machine; the break it is checked for is set once the reader has measured the flow.
      await act(async () => {
        await vi.waitFor(() => expect(view.container.querySelector('#chapter-les-2')).not.toBeNull());
      });

      expect(view.container.querySelector('#chapter-les-2').style.breakBefore).toBe('column');
    } finally {
      view?.unmount();
      restoreLayout();
      if (originalRangeRects) Object.defineProperty(rangePrototype, 'getClientRects', originalRangeRects);
      else delete rangePrototype.getClientRects;
    }
  });

  it('does not force a single page break when the target column contains no reading text', async () => {
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ font: 'serif', size: 'md', focus: false, layout: 'single' }));
    const rangePrototype = Object.getPrototypeOf(document.createRange());
    const originalRangeRects = Object.getOwnPropertyDescriptor(rangePrototype, 'getClientRects');
    Object.defineProperty(rangePrototype, 'getClientRects', {
      configurable: true,
      value: () => [{ left: 3 * 824 + 8, top: 80, right: 3 * 824 + 128, bottom: 98, width: 120, height: 18 }],
    });
    const restoreLayout = mockBookFlowLayout({
      chapterStarts: { 'les-1': 1, 'les-2': 4 },
      endStart: 5,
      chapterTopOffsets: { 'les-1': 80, 'les-2': 80 },
      layout: 'single',
    });
    let view;
    try {
      view = renderAt('/classes/cls-1/modules/mod-1?view=book');
      // Wait for the chapter to be drawn, rather than assuming one flush is enough on a slower
      // machine; the break it is checked for is set once the reader has measured the flow.
      await act(async () => {
        await vi.waitFor(() => expect(view.container.querySelector('#chapter-les-2')).not.toBeNull());
      });

      expect(view.container.querySelector('#chapter-les-2').style.breakBefore).toBe('auto');
    } finally {
      view?.unmount();
      restoreLayout();
      if (originalRangeRects) Object.defineProperty(rangePrototype, 'getClientRects', originalRangeRects);
      else delete rangePrototype.getClientRects;
    }
  });

  it('preserves single-page chapter breaks when visible text occupies the target column', async () => {
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ font: 'serif', size: 'md', focus: false, layout: 'single' }));
    const rangePrototype = Object.getPrototypeOf(document.createRange());
    const originalRangeRects = Object.getOwnPropertyDescriptor(rangePrototype, 'getClientRects');
    Object.defineProperty(rangePrototype, 'getClientRects', {
      configurable: true,
      value: () => [{ left: 4 * 824 + 8, top: 80, right: 4 * 824 + 128, bottom: 98, width: 120, height: 18 }],
    });
    const restoreLayout = mockBookFlowLayout({
      chapterStarts: { 'les-1': 1, 'les-2': 4 },
      endStart: 5,
      chapterTopOffsets: { 'les-1': 80, 'les-2': 80 },
      layout: 'single',
    });
    let view;
    try {
      view = renderAt('/classes/cls-1/modules/mod-1?view=book');
      // Wait for the chapter to be drawn, rather than assuming one flush is enough on a slower
      // machine; the break it is checked for is set once the reader has measured the flow.
      await act(async () => {
        await vi.waitFor(() => expect(view.container.querySelector('#chapter-les-2')).not.toBeNull());
      });

      expect(view.container.querySelector('#chapter-les-2').style.breakBefore).toBe('column');
    } finally {
      view?.unmount();
      restoreLayout();
      if (originalRangeRects) Object.defineProperty(rangePrototype, 'getClientRects', originalRangeRects);
      else delete rangePrototype.getClientRects;
    }
  });

  it('ignores off-page overflow text when deciding whether to break in a two-page spread', async () => {
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ font: 'serif', size: 'md', focus: false, layout: 'two' }));
    const rangePrototype = Object.getPrototypeOf(document.createRange());
    const originalRangeRects = Object.getOwnPropertyDescriptor(rangePrototype, 'getClientRects');
    Object.defineProperty(rangePrototype, 'getClientRects', {
      configurable: true,
      value: () => [{ left: 4 * 408 + 8, top: 580, right: 4 * 408 + 128, bottom: 598, width: 120, height: 18 }],
    });
    const restoreLayout = mockBookFlowLayout({
      chapterStarts: { 'les-1': 1, 'les-2': 4 },
      endStart: 5,
      chapterTopOffsets: { 'les-1': 80, 'les-2': 80 },
      layout: 'two',
    });
    let view;
    try {
      view = renderAt('/classes/cls-1/modules/mod-1?view=book');
      // Wait for the chapter to be drawn, rather than assuming one flush is enough on a slower
      // machine; the break it is checked for is set once the reader has measured the flow.
      await act(async () => {
        await vi.waitFor(() => expect(view.container.querySelector('#chapter-les-2')).not.toBeNull());
      });

      expect(view.container.querySelector('#chapter-les-2').style.breakBefore).toBe('auto');
    } finally {
      view?.unmount();
      restoreLayout();
      if (originalRangeRects) Object.defineProperty(rangePrototype, 'getClientRects', originalRangeRects);
      else delete rangePrototype.getClientRects;
    }
  });

  it('resumes within a long chapter and starts the next chapter only after its final page', async () => {
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ font: 'serif', size: 'md', focus: false, layout: 'two' }));
    window.localStorage.setItem('discenda.bookPosition.v1.stu-1.mod-1', 'les-1');
    window.localStorage.setItem('discenda.bookPosition.v1.stu-1.mod-1.page', '3');
    setViewportWidth(820);
    const restoreLayout = mockBookFlowLayout({ chapterStarts: { 'les-1': 1, 'les-2': 4 }, endStart: 5, layout: 'two' });
    let view;
    try {
      view = renderAt('/classes/cls-1/modules/mod-1?view=book');
      await act(async () => {
        await vi.waitFor(() => expect(view.container.querySelector('[data-testid="book-page-flow"]')).not.toBeNull());
      });
      expect(view.container.querySelector('[data-testid="book-page-flow"]').style.columnWidth).toBe('392px');
      expect(view.container.querySelector('[data-testid="book-page-flow"]').style.columnCount).toBe('auto');
      expect(view.container.querySelector('[data-testid="book-page-flow"]').style.getPropertyValue('--book-page-width')).toBe('392px');
      expect(view.container.querySelector('nav[aria-label="Book page navigation"]').textContent).toContain('Pages 1–2 of 6');

      const continueButton = [...view.container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Continue reading');
      expect(continueButton).toBeTruthy();
      act(() => continueButton.click());
      await flush();
      expect(view.container.querySelector('nav[aria-label="Book page navigation"]').textContent).toContain('Pages 3–4 of 6');
      expect(view.container.querySelector('[data-current-search]').textContent).toContain('chapter=les-1&page=3');
      const flow = view.container.querySelector('[data-testid="book-page-flow"]');
      const currentScrollLeft = flow.scrollLeft;
      expect(currentScrollLeft).toBe(816);
      act(() => window.dispatchEvent(new Event('beforeprint')));
      expect(flow.scrollLeft).toBe(0);
      act(() => window.dispatchEvent(new Event('afterprint')));
      expect(flow.scrollLeft).toBe(currentScrollLeft);

      const singlePage = [...(await openReadingSettings(view.container)).querySelectorAll('[role="radiogroup"][aria-label="Book page layout"] [role="radio"]')]
        .find((button) => button.textContent.trim() === 'Single page');
      act(() => singlePage.click());
      await flush();
      expect(view.container.querySelector('[data-book-reader]').dataset.readerLayout).toBe('single');
      expect(flow.style.columnWidth).toBe('800px');
      expect(flow.style.columnCount).toBe('auto');
      expect(flow.style.getPropertyValue('--book-page-width')).toBe('800px');
      expect(view.container.querySelector('nav[aria-label="Book page navigation"]').textContent).toContain('Page 4 of 6');
      expect(view.container.querySelector('[data-current-search]').textContent).toContain('chapter=les-1&page=3');

      act(() => view.container.querySelector('[aria-label="Next page"]').click());
      await flush();
      expect(view.container.querySelector('nav[aria-label="Book page navigation"]').textContent).toContain('Page 5 of 6');
      expect(view.container.querySelector('[data-current-search]').textContent).toContain('chapter=les-2');
      expect(view.container.querySelector('#chapter-les-2').getAttribute('aria-hidden')).toBe('false');

      act(() => view.container.querySelector('[aria-label="Previous page"]').click());
      await flush();
      expect(view.container.querySelector('nav[aria-label="Book page navigation"]').textContent).toContain('Page 4 of 6');
      expect(view.container.querySelector('[data-current-search]').textContent).toContain('chapter=les-1&page=3');
      expect(window.localStorage.getItem('discenda.bookPosition.v1.stu-1.mod-1.page')).toBe('3');

      view.unmount();
      view = renderAt('/classes/cls-1/modules/mod-1?view=book');
      // Coming back to the module, the resume card is drawn once the reader has a position to resume
      // from: wait for it, rather than assuming one flush is enough on a slower machine.
      await act(async () => {
        await vi.waitFor(() => {
          expect([...view.container.querySelectorAll('button')]
            .some((button) => button.textContent.trim() === 'Continue reading')).toBe(true);
        });
      });
      const resumeAgain = [...view.container.querySelectorAll('button')]
        .find((button) => button.textContent.trim() === 'Continue reading');
      act(() => resumeAgain.click());
      await flush();
      expect(view.container.querySelector('nav[aria-label="Book page navigation"]').textContent).toContain('Page 4 of 6');
      expect(view.container.querySelector('[data-current-search]').textContent).toContain('chapter=les-1&page=3');
    } finally {
      view?.unmount();
      restoreLayout();
    }
  });

  it.each([
    ['tablet', 820],
    ['laptop', 1366],
  ])('supports single pages and working two-page spreads on a %s viewport', async (_device, width) => {
    setViewportWidth(width);
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-book-reader]')).not.toBeNull());
    });

    const reader = container.querySelector('[data-book-reader]');
    const spread = container.querySelector('[data-testid="book-page-spread"]');
    const pageLayout = (await openReadingSettings(container)).querySelector('[role="radiogroup"][aria-label="Book page layout"]');
    const pageNavigation = container.querySelector('nav[aria-label="Book page navigation"]');
    expect(spread.className).toContain('bg-surface');
    expect(spread.className).toContain('border-line');
    expect(spread.className).toContain('shadow-card');
    expect(reader.dataset.readerLayout).toBe('single');
    // The choice lives in a field of its own, which the CSS hides on a phone rather than the control
    // hiding itself, so the page-layout group is always present and only offered where it applies.
    expect(pageLayout.closest('.reading-field').className).toContain('reading-field--spread');
    expect(pageNavigation.textContent).toContain('Page 1 of 4');
    expect([...spread.querySelectorAll('.book-page[aria-hidden="false"]')].map((page) => page.dataset.bookPage)).toEqual(['0']);

    const twoPages = [...pageLayout.querySelectorAll('[role="radio"]')].find((button) => button.textContent.trim() === 'Two pages');
    act(() => twoPages.click());
    await flush();

    expect(reader.dataset.readerLayout).toBe('two');
    expect(spread.dataset.pageCount).toBe('2');
    let visiblePages = [...spread.querySelectorAll('.book-page[aria-hidden="false"]')];
    expect(visiblePages.map((page) => page.dataset.bookPage)).toEqual(['0', '1']);
    expect(visiblePages.map((page) => page.dataset.spreadSide)).toEqual(['left', 'right']);
    expect(visiblePages[0].textContent).toContain('Learning Module');
    expect(visiblePages[1].textContent).toContain('Foundations of Modularity');
    expect(visiblePages[1].textContent).toContain('1. Introduction');
    expect(visiblePages[1].querySelector('.book-page-card').className).toContain('p-4');
    expect(visiblePages[1].querySelector('.book-page-card').className).toContain('sm:p-6');
    expect(pageNavigation.textContent).toContain('Pages 1–2 of 4');

    act(() => pageNavigation.querySelector('[aria-label="Next page"]').click());
    await flush();
    expect(pageNavigation.textContent).toContain('Pages 3–4 of 4');
    expect(pageNavigation.querySelector('[aria-label="Next page"]').disabled).toBe(true);
    expect(pageNavigation.querySelector('[aria-label="Previous page"]').disabled).toBe(false);
    expect(container.querySelector('[data-current-search]').textContent).toContain('chapter=les-2');
    visiblePages = [...spread.querySelectorAll('.book-page[aria-hidden="false"]')];
    expect(visiblePages.map((page) => page.dataset.bookPage)).toEqual(['2', '3']);

    act(() => pageNavigation.querySelector('[aria-label="Previous page"]').click());
    await flush();
    expect(pageNavigation.textContent).toContain('Pages 1–2 of 4');

    const singlePage = [...pageLayout.querySelectorAll('[role="radio"]')].find((button) => button.textContent.trim() === 'Single page');
    act(() => singlePage.click());
    await flush();
    expect(reader.dataset.readerLayout).toBe('single');
    expect(pageNavigation.textContent).toContain('Page 1 of 4');
    expect([...spread.querySelectorAll('.book-page[aria-hidden="false"]')].map((page) => page.dataset.bookPage)).toEqual(['0']);

    act(() => pageNavigation.querySelector('[aria-label="Next page"]').click());
    await flush();
    expect(pageNavigation.textContent).toContain('Page 2 of 4');
    expect(container.querySelector('[data-current-search]').textContent).toContain('chapter=les-1');
    unmount();
  });

  // Whether a table scrolls is decided per table from real layout, which a test DOM has none of, so
  // it is not asserted here: `module-reader.spec.js` checks it in a browser. What is asserted is that
  // the two-page reader does not force every table into a non-scrolling, crushed layout.
  it('leaves two-page book tables able to scroll when they are too wide for the page', async () => {
    setViewportWidth(1024);
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ font: 'serif', size: 'md', focus: false, layout: 'two' }));
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-book-reader]')).not.toBeNull());
    });

    const tableRegion = container.querySelector('.rich-table-scroll');
    expect(container.querySelector('[data-book-reader]').dataset.readerLayout).toBe('two');
    expect(tableRegion).not.toBeNull();
    expect(tableRegion.querySelector('table')).not.toBeNull();
    // The wrapper carries the table's caption, so a wide table is announced with the right name, and
    // it is a scroll region until the reader has measured the table and found that it fits.
    expect(tableRegion.getAttribute('data-table-label')).toBe('Key terms');
    expect(tableRegion.getAttribute('aria-label')).toBe('Scrollable table: Key terms');
    expect(tableRegion.getAttribute('tabindex')).toBe('0');
    unmount();
  });

  it('aligns deep links and the end-of-book URL with the correct saved spread', async () => {
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ font: 'serif', size: 'md', focus: false, layout: 'two' }));
    const chapter = renderAt('/classes/cls-1/modules/mod-1?view=book&chapter=les-1');
    await act(async () => {
      await vi.waitFor(() => expect(chapter.container.querySelector('[data-book-reader]')).not.toBeNull());
    });

    let pageNavigation = chapter.container.querySelector('nav[aria-label="Book page navigation"]');
    expect(pageNavigation.textContent).toContain('Pages 1–2 of 4');
    expect(chapter.container.querySelector('[data-current-search]').textContent).toContain('chapter=les-1');
    expect([...chapter.container.querySelectorAll('.book-page[aria-hidden="false"]')].map((page) => page.dataset.bookPage)).toEqual(['0', '1']);
    expect(pageNavigation.querySelector('[aria-label="Previous page"]').disabled).toBe(true);
    act(() => pageNavigation.querySelector('[aria-label="Next page"]').click());
    await flush();
    pageNavigation = chapter.container.querySelector('nav[aria-label="Book page navigation"]');
    expect(pageNavigation.textContent).toContain('Pages 3–4 of 4');
    expect(chapter.container.querySelector('[data-current-search]').textContent).toContain('chapter=les-2');
    expect(pageNavigation.querySelector('[aria-label="Next page"]').disabled).toBe(true);
    chapter.unmount();

    const end = renderAt('/classes/cls-1/modules/mod-1?view=book&end=1');
    await act(async () => {
      await vi.waitFor(() => expect(end.container.querySelector('[data-book-reader]')).not.toBeNull());
    });
    pageNavigation = end.container.querySelector('nav[aria-label="Book page navigation"]');
    expect(pageNavigation.textContent).toContain('Pages 3–4 of 4');
    expect([...end.container.querySelectorAll('.book-page[aria-hidden="false"]')].map((page) => page.dataset.bookPage)).toEqual(['2', '3']);
    expect(end.container.querySelector('[data-current-search]').textContent).toContain('end=1');
    expect(pageNavigation.querySelector('[aria-label="Next page"]').disabled).toBe(true);
    end.unmount();
  });

  it('reads a book link as chapters on a phone, and keeps the saved spread for a screen that fits it', async () => {
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ font: 'serif', size: 'lg', focus: false, layout: 'two' }));
    setViewport(390, 800);
    const phone = renderAt('/classes/cls-1/modules/mod-1?view=book');
    for (let i = 0; i < 10 && !phone.container.querySelector('[data-lesson-reader]'); i += 1) await flush();

    // A phone has no room for a measured page, so the paginated book is not painted at all: the book
    // link reads as chapters, and nothing else on the page has to change to make that true.
    expect(phone.container.querySelector('[data-lesson-reader]')).not.toBeNull();
    expect(phone.container.querySelector('[data-book-reader]')).toBeNull();
    expect(phone.container.querySelector('[data-testid="book-page-spread"]')).toBeNull();
    expect(phone.container.querySelector('[data-testid="book-page-flow"]')).toBeNull();
    // There is no reading-mode switch to press either, because there is only one mode to read in.
    expect(phone.container.textContent).not.toContain('Read as book');
    phone.unmount();

    // The same link on a screen with room for the book still honours the spread the reader saved.
    setViewport(1180, 820);
    const laptop = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await act(async () => {
      await vi.waitFor(() => expect(laptop.container.querySelector('[data-book-reader]')).not.toBeNull());
    });
    const book = laptop.container.querySelector('[data-book-reader]');
    const spread = laptop.container.querySelector('[data-testid="book-page-spread"]');
    expect(book.dataset.readerLayout).toBe('two');
    expect(spread.dataset.pageCount).toBe('2');
    expect([...spread.querySelectorAll('.book-page[aria-hidden="false"]')].map((page) => page.dataset.bookPage)).toEqual(['0', '1']);
    expect(laptop.container.querySelector('nav[aria-label="Book page navigation"]').textContent).toContain('Pages 1–2 of');
    laptop.unmount();
  });

  it('offers the paginated book only on a screen with room for a page', () => {
    // The book paints measured pages in a fixed-height box. A phone cannot give it that room once the
    // app's own header, tab bar and bottom navigation are on screen, so it reads chapters instead —
    // which is why the phone is the first thing this answers for.
    expect(canReadAsBook(390, 844)).toBe(false);
    expect(canReadAsBook(393, 727)).toBe(false);
    expect(canReadAsBook(480, 900)).toBe(false);
    // A small tablet held upright has the room for a page and keeps the book.
    expect(canReadAsBook(768, 1024)).toBe(true);
    expect(canReadAsBook(1024, 768)).toBe(true);
    expect(canReadAsBook(1366, 768)).toBe(true);
    // A landscape phone has the width of a page but not its height: once the header, tab bar and bottom
    // navigation are taken, a page holds a couple of lines and the reader spends the chapter turning.
    expect(canReadAsBook(900, 414)).toBe(false);
    expect(canReadAsBook(844, 390)).toBe(false);
    // An embedding that reports no height keeps the width rule rather than guessing.
    expect(canReadAsBook(1024, 0)).toBe(true);
    // Whatever the shape, the book is never offered where a page is not: a page is the narrower ask.
    for (const [width, height] of [[1366, 768], [1024, 768], [768, 1024], [820, 1180], [390, 844], [900, 414]]) {
      if (canShowBookSpread(width, height)) expect(canReadAsBook(width, height)).toBe(true);
    }
  });

  it('offers a two-page spread only on a landscape screen with room for both pages', () => {
    // Laptops and desktops.
    expect(canShowBookSpread(1366, 768)).toBe(true);
    expect(canShowBookSpread(1024, 768)).toBe(true);
    expect(canShowBookSpread(768, 600)).toBe(true);
    // A tablet held sideways: more width than height.
    expect(canShowBookSpread(1024, 768)).toBe(true);
    expect(canShowBookSpread(1180, 820)).toBe(true);
    // A tablet held upright, or a phone: not enough room for two readable columns.
    expect(canShowBookSpread(768, 1024)).toBe(false);
    expect(canShowBookSpread(820, 1180)).toBe(false);
    expect(canShowBookSpread(834, 1112)).toBe(false);
    expect(canShowBookSpread(390, 844)).toBe(false);
    // Narrower than the minimum width is never a spread, however tall it is.
    expect(canShowBookSpread(767, 400)).toBe(false);
    // A viewport that reports no height (an unusual embedding) keeps the previous width rule.
    expect(canShowBookSpread(1024, 0)).toBe(true);
  });

  it('keeps a portrait tablet on a single page and turns the spread on when it is held sideways', async () => {
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ font: 'serif', size: 'md', focus: false, layout: 'two' }));
    setViewport(820, 1180);
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-book-reader]')).not.toBeNull());
    });

    const reader = container.querySelector('[data-book-reader]');
    const spread = container.querySelector('[data-testid="book-page-spread"]');
    expect(reader.dataset.readerLayout).toBe('single');
    expect(spread.dataset.pageCount).toBe('1');
    expect([...spread.querySelectorAll('.book-page[aria-hidden="false"]')].map((page) => page.dataset.bookPage)).toEqual(['0']);

    // The saved preference is not thrown away: the choice is remembered, just not usable yet.
    const layoutOptions = [...(await openReadingSettings(container)).querySelectorAll('[role="radiogroup"][aria-label="Book page layout"] [role="radio"]')];
    const twoPages = layoutOptions.find((button) => button.textContent.trim() === 'Two pages');
    const singlePage = layoutOptions.find((button) => button.textContent.trim() === 'Single page');
    expect(twoPages.disabled).toBe(true);
    expect(twoPages.getAttribute('title')).toContain('landscape');
    // The visible choice describes the page on screen; the saved preference is kept for later.
    expect(singlePage.getAttribute('aria-checked')).toBe('true');
    expect(twoPages.getAttribute('aria-checked')).toBe('false');

    act(() => setViewport(1180, 820));
    await flush();
    expect(reader.dataset.readerLayout).toBe('two');
    expect(spread.dataset.pageCount).toBe('2');
    expect([...spread.querySelectorAll('.book-page[aria-hidden="false"]')].map((page) => page.dataset.bookPage)).toEqual(['0', '1']);
    expect(container.querySelector('nav[aria-label="Book page navigation"]').textContent).toContain('Pages 1–2 of 4');
    unmount();
  });

  it('turns module book pages in both directions with touch swipes and laptop arrow keys', async () => {
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-book-reader]')).not.toBeNull());
    });

    const reader = container.querySelector('[data-book-reader]');
    const chapterOne = container.querySelector('#chapter-les-1');
    const chapterTwo = container.querySelector('#chapter-les-2');
    const pageNavigation = container.querySelector('nav[aria-label="Book page navigation"]');
    expect(reader.getAttribute('tabindex')).toBe('0');
    expect(pageNavigation.textContent).toContain('Page 1 of 4');
    expect(pageNavigation.querySelector('[aria-label="Previous page"]').disabled).toBe(true);
    expect(chapterOne.getAttribute('aria-hidden')).toBe('true');

    // Vertical reading movement does not accidentally turn a page.
    act(() => {
      dispatchTouch(reader, 'touchstart', { x: 100, y: 100 });
      dispatchTouch(reader, 'touchend', { x: 104, y: 180 });
    });
    expect(pageNavigation.textContent).toContain('Page 1 of 4');

    // Laptop keyboard navigation moves forward; a left swipe moves forward too.
    act(() => reader.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })));
    expect(chapterOne.getAttribute('aria-hidden')).toBe('false');
    expect(pageNavigation.textContent).toContain('Page 2 of 4');
    const tableScroller = container.querySelector('.rich-table-scroll');
    act(() => {
      dispatchTouch(tableScroller, 'touchstart', { x: 180, y: 120 });
      dispatchTouch(tableScroller, 'touchend', { x: 90, y: 118 });
    });
    expect(pageNavigation.textContent).toContain('Page 2 of 4');

    act(() => {
      dispatchTouch(reader, 'touchstart', { x: 180, y: 120 });
      dispatchTouch(reader, 'touchend', { x: 90, y: 118 });
    });
    expect(chapterOne.getAttribute('aria-hidden')).toBe('true');
    expect(chapterTwo.getAttribute('aria-hidden')).toBe('false');
    expect(pageNavigation.textContent).toContain('Page 3 of 4');

    // A right swipe and the opposite arrow key both turn back toward the cover.
    act(() => {
      dispatchTouch(reader, 'touchstart', { x: 90, y: 118 });
      dispatchTouch(reader, 'touchend', { x: 180, y: 120 });
    });
    expect(chapterOne.getAttribute('aria-hidden')).toBe('false');
    expect(chapterTwo.getAttribute('aria-hidden')).toBe('true');
    act(() => reader.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })));
    expect(pageNavigation.textContent).toContain('Page 1 of 4');
    expect(chapterOne.getAttribute('aria-hidden')).toBe('true');

    const now = vi.spyOn(Date, 'now');
    try {
      now.mockReturnValue(10_000);
      act(() => reader.dispatchEvent(new WheelEvent('wheel', { deltaX: 100, bubbles: true, cancelable: true })));
      expect(pageNavigation.textContent).toContain('Page 2 of 4');
      now.mockReturnValue(10_500);
      act(() => reader.dispatchEvent(new WheelEvent('wheel', { deltaX: -100, bubbles: true, cancelable: true })));
      expect(pageNavigation.textContent).toContain('Page 1 of 4');
    } finally {
      now.mockRestore();
    }

    unmount();
  });

  it('moves the book to the next spread without anything laid over the pages', async () => {
    const book = await openTwoPageBook();
    const { unmount, container, spread, flow } = book;
    try {
      expect(spread.dataset.layout).toBe('two');
      expect(flow.scrollLeft).toBe(0);

      book.turn();
      await flush();

      // A page is a place in the book's own flow: the spread is shown by moving the flow, and
      // nothing is drawn over it. (`.book-flip` was the removed flip layer: it must not come back.)
      expect(flow.scrollLeft).toBe(816);
      expect(container.querySelector('.book-flip')).toBeNull();
      const pages = container.querySelector('[data-testid="book-page-spread"]').querySelectorAll('.book-page[aria-hidden="false"]');
      expect(pages.length).toBeGreaterThan(0);

      book.turn('ArrowLeft');
      await flush();
      expect(flow.scrollLeft).toBe(0);
    } finally {
      unmount();
      book.restoreLayout();
    }
  });

  it('moves the book by one page when there is no spread', async () => {
    // A single page is one scroll either way: the book moves to the next page.
    setViewport(900, 700);
    const restoreLayout = mockBookFlowLayout({ chapterStarts: { 'les-1': 1, 'les-2': 2 }, endStart: 3 });
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    try {
      await act(async () => {
        await vi.waitFor(() => expect(container.querySelector('[data-book-reader]')).not.toBeNull());
      });
      const spread = container.querySelector('[data-testid="book-page-spread"]');
      expect(spread.dataset.layout).toBe('single');

      const reader = container.querySelector('[data-book-reader]');
      const flow = container.querySelector('[data-testid="book-page-flow"]');
      act(() => reader.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })));
      await flush();
      expect(flow.scrollLeft).toBeGreaterThan(0);
      expect(container.querySelector('.book-flip')).toBeNull();
    } finally {
      unmount();
      restoreLayout();
    }
  });

  it('turns a page once on a trackpad gesture without scrolling the page underneath', async () => {
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-book-reader]')).not.toBeNull());
    });

    const reader = container.querySelector('[data-book-reader]');
    const pageNavigation = container.querySelector('nav[aria-label="Book page navigation"]');
    expect(pageNavigation.textContent).toContain('Page 1 of 4');

    // The listener is attached with the element itself, so no extra frame is needed.
    await flush();
    const gesture = new WheelEvent('wheel', { deltaX: 120, deltaY: 0, bubbles: true, cancelable: true });
    act(() => { reader.dispatchEvent(gesture); });
    expect(pageNavigation.textContent).toContain('Page 2 of 4');
    // The gesture is refused at the source so the window cannot scroll during the turn.
    expect(gesture.defaultPrevented).toBe(true);
    unmount();
  });

  it('lets a teacher turn between individual lessons in both directions with laptop arrow keys', async () => {
    mockClassContext.canManage = true;
    mockClassContext.user = { id: 'teacher-1', role: 'TEACHER' };
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?lesson=les-1');
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-lesson-reader]')).not.toBeNull());
    });

    let reader = container.querySelector('[data-lesson-reader]');
    expect(reader.getAttribute('tabindex')).toBe('0');
    expect(container.textContent).toContain('Foundations of Modularity');
    await openReadingSettings(container);
    const largerText = container.querySelector('button[aria-label="Larger text"]');
    act(() => largerText.click());
    await flush();
    expect(container.querySelector('.rich-book').className).toContain('rich-book-lg');
    expect(container.querySelector('.reader-scaled-content').getAttribute('data-reader-size')).toBe('lg');

    act(() => reader.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })));
    await flush();
    expect(container.textContent).toContain('Dependency Rules & Pitfalls');
    expect(container.querySelector('.rich-book').className).toContain('rich-book-lg');
    expect(container.querySelector('.reader-scaled-content').getAttribute('data-reader-size')).toBe('lg');

    reader = container.querySelector('[data-lesson-reader]');
    act(() => reader.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })));
    await flush();
    expect(container.textContent).toContain('Foundations of Modularity');

    unmount();
  });

  it('keeps immersive controls in a non-overlapping toolbar on a narrow landscape screen', async () => {
    // The immersive book needs a screen wide enough to paint a page, so this is the narrowest case
    // that can reach it rather than a phone held upright.
    setViewport(768, 620);
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await flush();

    expect(container.querySelector('[data-reader-toolbar]')).not.toBeNull();
    expect(container.querySelector('[data-testid="book-immersive-toolbar"]')).toBeNull();
    // Focus mode is one of the settings, so the panel is opened first.
    await openReadingSettings(container);
    const focusButton = [...container.querySelectorAll('button')]
      .find((button) => button.textContent.trim() === 'Focus mode');
    expect(focusButton).toBeTruthy();
    expect(focusButton.className).not.toContain('hidden lg:inline-flex');

    act(() => focusButton.click());
    await flush();

    const reader = container.querySelector('[data-module-reader]');
    const tools = container.querySelector('[data-testid="book-immersive-toolbar"]');
    expect(reader.dataset.readerImmersive).toBe('true');
    expect(container.querySelector('[data-reader-toolbar]')).toBeNull();
    expect(tools.tagName).toBe('HEADER');
    expect(tools.classList.contains('book-immersive-toolbar')).toBe(true);
    expect(tools.textContent).toContain('Immersive reading');
    expect(tools.querySelector('[data-testid="book-reader-settings-toggle"]').textContent).toContain('Reading settings');
    // Turning focus mode on carries the open settings across to the immersive header, which is where
    // the chapter jump then lives.
    expect(tools.querySelector('[data-testid="book-reader-settings-toggle"]').getAttribute('aria-expanded')).toBe('true');
    expect(tools.querySelector('[aria-label="Reading display options"]')).not.toBeNull();
    expect(tools.querySelector('select[aria-label="Jump to chapter"]')).not.toBeNull();
    expect(container.querySelector('[data-book-navigation="top"]')).toBeNull();
    expect(container.querySelector('[data-book-navigation="bottom"]')).not.toBeNull();

    unmount();
  });

  it('renders a cohesive book view with cover, table of contents, sequential chapters, typography controls, and completion trigger', async () => {
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await act(async () => {
      await vi.waitFor(() => expect(container.textContent).toContain('Learning Module'));
    });

    // Front matter & cover
    expect(container.textContent).toContain('Learning Module');
    expect(container.textContent).toContain('Learning Objectives');
    expect(container.textContent).toContain('Explain high cohesion and low coupling');
    expect(container.textContent).toContain('Table of contents');
    const mobileContents = container.querySelector('select[aria-label="Jump to chapter"]');
    expect(mobileContents).not.toBeNull();
    expect(mobileContents.parentElement.parentElement.parentElement.className).toContain('lg:hidden');
    expect(container.textContent).toContain('0/2 complete');

    // Chapter 1 content uses textbook .rich-book styling (default serif)
    expect(container.textContent).toContain('Chapter 1 of 2');
    expect(container.textContent).toContain('Foundations of Modularity');
    expect(container.textContent).toContain('Modularity breaks a system into understandable parts.');
    expect(container.textContent).toContain('From components to systems');
    expect(container.textContent).toContain('Quick check');
    expect(container.querySelectorAll('svg[role="img"]')).toHaveLength(1);
    expect(container.textContent).toContain('What supports high cohesion?');
    const rich = container.querySelector('.rich-book');
    const scaledReaderContent = container.querySelector('#chapter-les-1 .reader-scaled-content');
    expect(rich).not.toBeNull();
    expect(scaledReaderContent).not.toBeNull();
    expect(scaledReaderContent.getAttribute('data-reader-size')).toBe('md');
    expect(rich.className).toContain('rich-book-serif');
    // The wrapper is always there and already knows the table's name; it becomes a scrollable region
    // only once the browser has measured the table and found it too wide for the page column (see
    // fitBookTables). A test DOM has no layout, so here it is the plumbing that is asserted.
    const tableWrapper = rich.querySelector('.rich-table-scroll');
    expect(tableWrapper).not.toBeNull();
    expect(tableWrapper.getAttribute('data-table-label')).toBe('Key terms');
    expect(tableWrapper.querySelector('table').textContent).toContain('Cohesion');

    // Chapter 2 is locked behind Chapter 1
    expect(container.textContent).toContain('Chapter 2 of 2 · Locked');
    expect(container.textContent).toContain('Complete Chapter 1 (“Foundations of Modularity”) to unlock this chapter.');

    // Toggle typography to Sans. Both the typeface and the text size are reading settings, so the
    // panel is opened the way a reader opens it.
    await openReadingSettings(container);
    const sansBtn = [...container.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Sans');
    expect(sansBtn).toBeTruthy();
    await act(async () => {
      sansBtn.click();
    });
    expect(container.querySelector('.rich-book').className).not.toContain('rich-book-serif');

    // Text-size controls should visibly select distinct reader classes and persist the choice.
    const smallerText = container.querySelector('button[aria-label="Smaller text"]');
    const defaultText = container.querySelector('button[aria-label="Default text size"]');
    const largerText = container.querySelector('button[aria-label="Larger text"]');
    expect(smallerText).toBeTruthy();
    expect(defaultText.getAttribute('aria-pressed')).toBe('true');
    await act(async () => { largerText.click(); });
    expect(rich.className).toContain('rich-book-lg');
    expect(scaledReaderContent.getAttribute('data-reader-size')).toBe('lg');
    expect([...container.querySelectorAll('.reader-scaled-content')].every((content) => content.getAttribute('data-reader-size') === 'lg')).toBe(true);
    expect(largerText.getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(window.localStorage.getItem('discenda.readerPrefs')).size).toBe('lg');
    await act(async () => { smallerText.click(); });
    expect(rich.className).toContain('rich-book-sm');
    expect(scaledReaderContent.getAttribute('data-reader-size')).toBe('sm');
    expect([...container.querySelectorAll('.reader-scaled-content')].every((content) => content.getAttribute('data-reader-size') === 'sm')).toBe(true);
    await act(async () => { defaultText.click(); });
    expect(rich.className).not.toContain('rich-book-sm');
    expect(rich.className).not.toContain('rich-book-lg');
    expect(scaledReaderContent.getAttribute('data-reader-size')).toBe('md');
    expect([...container.querySelectorAll('.reader-scaled-content')].every((content) => content.getAttribute('data-reader-size') === 'md')).toBe(true);

    // Mark Chapter 1 completed directly inside book view
    const completeBtn = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('Mark Chapter 1 as completed'));
    expect(completeBtn).toBeTruthy();
    await act(async () => {
      completeBtn.click();
    });
    expect(mockPost).toHaveBeenCalledWith('/lessons/les-1/complete');

    unmount();
  });

  it.each(['green', 'blue', 'pink'])('persists %s when highlighting selected text and recolouring a mark', async (colour) => {
    window.localStorage.setItem('discenda.readerPrefs', JSON.stringify({ highlightColour: colour }));
    const view = renderAt('/classes/cls-1/modules/mod-1?lesson=les-1');
    const originalRect = Range.prototype.getBoundingClientRect;
    Range.prototype.getBoundingClientRect = () => ({ top: 100, left: 100, bottom: 120, width: 120, height: 20 });
    try {
      await flush();
      const text = view.container.querySelector('.rich-book h3').firstChild;
      const range = document.createRange();
      range.selectNodeContents(text);
      const selection = window.getSelection();
      selection.removeAllRanges(); selection.addRange(range);
      act(() => document.dispatchEvent(new Event('pointerup')));
      await flush();
      const save = [...view.container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Highlight');
      expect(save).toBeTruthy();
      await act(async () => save.click());
      expect(mockPost).toHaveBeenCalledWith('/highlights', expect.objectContaining({ lessonId: 'les-1', colour }));
      const mark = view.container.querySelector('mark[data-reading-highlight="hl-1"]');
      await act(async () => mark.click());
      const swatch = view.container.querySelector(`[data-testid="highlight-toolbar"] button[data-colour="${colour}"]`);
      await act(async () => swatch.click());
      expect(api.patch).toHaveBeenCalledWith('/highlights/hl-1', expect.objectContaining({ colour, note: 'Remember this for the quiz' }));
    } finally {
      window.getSelection().removeAllRanges();
      Range.prototype.getBoundingClientRect = originalRect;
      view.unmount();
    }
  });

  it('paints a saved highlight in the lesson text and offers to remove it', async () => {
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?lesson=les-1');
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-lesson-reader]')).not.toBeNull());
    });

    const mark = container.querySelector('mark[data-reading-highlight="hl-1"]');
    expect(mark).not.toBeNull();
    expect(mark.textContent).toBe('understandable parts');
    // The reader's note colour wins: the saved green, not the yellow chosen in settings.
    expect(mark.getAttribute('data-highlight-colour')).toBe('green');
    // The rest of the lesson is untouched.
    expect(container.querySelector('.rich-book h3').textContent).toBe('1. Introduction');
    // The list of marks says they are nobody else's business.
    const list = container.querySelector('[aria-label="Your highlights"]');
    expect(list).not.toBeNull();
    expect(list.textContent).toContain('Private to you — your teacher cannot see them');

    act(() => mark.click());
    await flush();
    const toolbar = container.querySelector('[data-testid="highlight-toolbar"]');
    expect(toolbar).not.toBeNull();
    expect(toolbar.getAttribute('aria-label')).toBe('Highlight options');
    expect(toolbar.textContent).toContain('Note');

    const remove = toolbar.querySelector('[aria-label="Remove this highlight"]');
    await act(async () => {
      remove.click();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(mockDelete).toHaveBeenCalledWith('/highlights/hl-1');
    unmount();
  });

  it('offers a highlighter colour in the reading settings that is remembered', async () => {
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-book-reader]')).not.toBeNull());
    });

    await openReadingSettings(container);
    const blue = container.querySelector('button[aria-label="Blue highlighter"]');
    expect(blue).not.toBeNull();
    act(() => blue.click());
    await flush();

    expect(blue.getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(window.localStorage.getItem('discenda.readerPrefs')).highlightColour).toBe('blue');
    expect(container.querySelector('mark[data-reading-highlight="hl-1"]').getAttribute('data-highlight-colour')).toBe('green');
    unmount();
  });

  it('groups the reading settings under their own labels instead of one cramped row', async () => {
    setViewport(820, 600);
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-book-reader]')).not.toBeNull());
    });

    const settings = await openReadingSettings(container);
    expect(settings).not.toBeNull();
    for (const title of ['Typeface', 'Text size', 'Pages', 'Highlighter']) {
      expect(settings.textContent).toContain(title);
    }
    // Each choice keeps its own accessible name, so the panel is usable with a screen reader.
    expect(settings.querySelector('[role="radiogroup"][aria-label="Typeface"]')).not.toBeNull();
    expect(settings.querySelector('[role="radiogroup"][aria-label="Text size"]')).not.toBeNull();
    expect(settings.querySelector('[role="group"][aria-label="Highlighter colour"]')).not.toBeNull();
    expect(settings.querySelector('[role="radiogroup"][aria-label="Book page layout"]')).not.toBeNull();
    expect([...settings.querySelectorAll('button[aria-pressed]')].some((button) => button.getAttribute('aria-label') === 'Yellow highlighter')).toBe(true);
    // A student is told plainly that their highlights are their own business, in one line beside the
    // colour choices rather than a paragraph under them.
    const highlighter = settings.querySelector('[role="group"][aria-label="Highlighter colour"]').closest('.reading-field');
    expect(highlighter.textContent).toContain('Only you see these');
    expect(highlighter.textContent).toContain('Highlighter');
    unmount();
  });

  it('opens the reading settings without moving the button that opened them', async () => {
    setViewportWidth(1280);
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-book-reader]')).not.toBeNull());
    });

    const toggle = container.querySelector('[data-testid="book-reader-settings-toggle"]');
    expect(toggle).not.toBeNull();
    // The panel is a sibling of the button, not a <details> the button is inside: that is what used
    // to drag the button out of the header and onto the panel's row when the panel was opened.
    expect(toggle.closest('details')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBeTruthy();
    expect(container.querySelector(`#${CSS.escape(toggle.getAttribute('aria-controls'))}`)).toBeNull();

    act(() => toggle.click());
    await flush();

    // The same element is still the toggle, in the same part of the toolbar, now expanded.
    expect(container.querySelector('[data-testid="book-reader-settings-toggle"]')).toBe(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.closest('[data-reader-toolbar]')).not.toBeNull();
    // And the panel it controls is the one that appeared.
    const panel = container.querySelector(`#${CSS.escape(toggle.getAttribute('aria-controls'))}`);
    expect(panel).not.toBeNull();
    expect(panel.querySelector('[aria-label="Reading display options"]')).not.toBeNull();
    unmount();
  });

  it('aligns the reading settings as fields of equal height with a name on every one', async () => {
    setViewport(1280, 800);
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-book-reader]')).not.toBeNull());
    });

    const settings = await openReadingSettings(container);
    const row = settings.querySelector('.reading-settings-row');
    expect(row).not.toBeNull();
    const fields = [...row.querySelectorAll('.reading-field')];
    expect(fields.map((field) => field.querySelector('.reading-field-name').textContent))
      .toEqual(['Typeface', 'Text size', 'Pages', 'Highlighter']);

    // Every field is the same two parts — its name, then the control — so the CSS can put the names
    // on one line and the controls on the next.
    for (const field of fields) {
      expect(field.querySelector('.reading-field-label')).not.toBeNull();
      expect(field.querySelector('.reading-field-control')).not.toBeNull();
      // The name is not a label around the choices: clicking a field's name must not pick a value.
      expect(field.tagName).not.toBe('LABEL');
    }

    // A field is a named group, so a screen reader announces the name with the choices inside it.
    expect(settings.querySelector('[role="group"][aria-label="Highlighter"]')).not.toBeNull();
    // Focus mode and full screen close the panel on their own line.
    expect(settings.querySelector('.reading-settings-actions').querySelectorAll('button')).toHaveLength(2);
    unmount();
  });

  it('offers the page layout only where a spread is possible, and says why when it is not', async () => {
    setViewport(768, 1024);
    const { container, unmount } = renderAt('/classes/cls-1/modules/mod-1?view=book');
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-book-reader]')).not.toBeNull());
    });

    const settings = await openReadingSettings(container);
    const pages = settings.querySelector('[role="radiogroup"][aria-label="Book page layout"]').closest('.reading-field');
    // The field carries the reason it is unavailable, rather than leaving a dead option unexplained.
    expect(pages.className).toContain('reading-field--spread');
    unmount();
  });
});

describe('a table in the reader is only called fitted when it really fits', () => {
  // The wrapper of a fitted table clips, which is what makes its columns squeeze into the page. So
  // calling a table fitted while it is still too wide does not make it look wrong — it makes the
  // columns past the edge impossible to reach: no scrollbar, no swipe, nothing.
  const columns = (widths) => widths;

  it('fits a table that gives up its surplus and leaves every column readable', () => {
    expect(tableFitsItsColumn({ available: 680, fittedWidth: 678, overflowed: 678, columns: 3, columnWidths: columns([220, 226, 232]) })).toBe(true);
  });

  it('scrolls a table that is still wider than its column after squeezing', () => {
    // This is the phone bug: a 594px table reported as fitting a 317px column, then clipped.
    expect(tableFitsItsColumn({ available: 317, fittedWidth: 594, overflowed: 594, columns: 3, columnWidths: columns([207, 218, 169]) })).toBe(false);
    // And the browser's own answer is enough on its own: overflow left over is never a fit.
    expect(tableFitsItsColumn({ available: 317, fittedWidth: 315, overflowed: 594, columns: 3, columnWidths: columns([207, 218, 169]) })).toBe(false);
  });

  it('scrolls a table that only fits by breaking words apart', () => {
    // Squeezed to 315px in a 317px column, so it "fits" — but each of its three columns is 105px,
    // which splits "Technology" and "Microprocessors" down the middle. This is the small-text case:
    // the reader shrinks the type, and the table must not use that as licence to halve its columns.
    expect(tableFitsItsColumn({ available: 317, fittedWidth: 315, overflowed: 317, columns: 3, columnWidths: columns([105, 105, 105]) })).toBe(false);
    // The same table given room for readable columns is fitted instead.
    expect(tableFitsItsColumn({ available: 404, fittedWidth: 402, overflowed: 404, columns: 3, columnWidths: columns([134, 134, 134]) })).toBe(true);
  });

  it('never fits a table into no room at all', () => {
    expect(tableFitsItsColumn({ available: 0, fittedWidth: 0, overflowed: 0, columns: 1, columnWidths: [] })).toBe(false);
  });

  it('judges by the narrowest column, not the widest', () => {
    // An average would pass here; one starved column is all it takes to break a word in half.
    expect(tableFitsItsColumn({ available: 700, fittedWidth: 698, overflowed: 700, columns: 3, columnWidths: columns([300, 300, 98]) })).toBe(false);
  });
});

// Study Coach is a reward for finishing the module, but a teacher reviews it before students can.
// The teacher's chapter summaries carry no per-student progress at all — the API only sends
// `completed` and `locked` to students — so the completion question must not be asked of them.
describe('when the module Study Coach is offered', () => {
  // Exactly what GET /classes/:id/modules returns for a teacher (see lessonSummary in the API).
  const teacherChapters = [
    { id: 'l1', title: 'What is a computer?', status: 'PUBLISHED' },
    { id: 'l2', title: 'A short history of computing', status: 'PUBLISHED' },
  ];

  it('is offered to a teacher on any module, because they are there to review it', () => {
    expect(canShowModuleStudyCoach(true, teacherChapters)).toBe(true);
    // Even with no chapters loaded yet, the teacher's preview is not what gates it.
    expect(canShowModuleStudyCoach(true, [])).toBe(true);
  });

  it('is offered to a student only once every chapter is complete and unlocked', () => {
    const done = [{ completed: true, locked: false }, { completed: true, locked: false }];
    expect(canShowModuleStudyCoach(false, done)).toBe(true);

    expect(canShowModuleStudyCoach(false, [{ completed: true, locked: false }, { completed: false, locked: true }])).toBe(false);
    // A locked chapter is not finished work, whatever `completed` says.
    expect(canShowModuleStudyCoach(false, [{ completed: true, locked: true }])).toBe(false);
    expect(canShowModuleStudyCoach(false, [])).toBe(false);
  });

  it('would have been hidden from the teacher by the old inline check', () => {
    // The regression this guards: `chapters.every((ch) => ch.completed && !ch.locked)` is false
    // for teacher chapters, which have neither field, so the panel never appeared for them.
    expect(teacherChapters.every((ch) => ch.completed && !ch.locked)).toBe(false);
  });
});
