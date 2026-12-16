import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import QuizResults from './QuizResults.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = vi.fn();

const { authState, classState, socketState, apiMock } = vi.hoisted(() => {
  const listeners = new Map();
  const socket = {
    emit: vi.fn(),
    on: vi.fn((event, fn) => {
      const set = listeners.get(event) ?? new Set();
      set.add(fn);
      listeners.set(event, set);
    }),
    off: vi.fn((event, fn) => {
      listeners.get(event)?.delete(fn);
    }),
    trigger(event, payload) {
      for (const fn of listeners.get(event) ?? []) fn(payload);
    },
    reset() {
      listeners.clear();
      socket.emit.mockClear();
      socket.on.mockClear();
      socket.off.mockClear();
    },
  };
  return {
    authState: { can: () => true, runtime: { realtime: true } },
    classState: { cls: { id: 'class-1', status: 'ACTIVE' }, canManage: true, base: '/classes/class-1' },
    socketState: { current: socket },
    apiMock: {
      get: vi.fn(),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
      download: vi.fn().mockResolvedValue(undefined),
    },
  };
});

vi.mock('../../auth/AuthContext.jsx', () => ({
  useAuth: () => authState,
}));

vi.mock('./useClass.js', () => ({
  useClass: () => classState,
}));

vi.mock('../../lib/socket.js', () => ({
  getSocket: () => socketState.current,
  useSocket: () => socketState.current,
}));

vi.mock('../../lib/api.js', () => ({
  api: apiMock,
}));

function makeStudent(over = {}) {
  return {
    student: {
      id: 'student-1',
      name: 'Ana Santos',
      firstName: 'Ana',
      lastName: 'Santos',
      avatarFileId: null,
      studentNumber: '2026-0001',
      enrollmentStatus: 'ENROLLED',
    },
    status: 'IN_PROGRESS',
    excused: null,
    attempts: [{
      id: 'attempt-1',
      attemptNumber: 1,
      status: 'IN_PROGRESS',
      startedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      submittedAt: null,
      needsManualGrading: false,
      totalScore: null,
      maxScore: 3,
      terminated: null,
      reopened: null,
      violationCount: 0,
      progress: { answered: 1, total: 3 },
      lastSavedAt: new Date(Date.now() - 10_000).toISOString(),
      deadlineAt: new Date(Date.now() + 25 * 60_000).toISOString(),
      secondsLeft: 25 * 60,
      lastSeenAt: new Date(Date.now() - 5_000).toISOString(),
      online: true,
      away: false,
    }],
    countedAttemptId: null,
    score: null,
    percent: null,
    passed: null,
    lastSubmittedAt: null,
    ...over,
  };
}

function makeResults(over = {}) {
  const now = new Date().toISOString();
  return {
    at: now,
    quiz: {
      id: 'quiz-1',
      title: 'Midterm exam',
      kind: 'EXAM',
      questionCount: 3,
      timeLimitMinutes: 30,
      availableFrom: null,
      availableUntil: null,
      resultVisibility: 'IMMEDIATE',
      resultsPublishedAt: null,
      strictMode: true,
      violationWarnings: 1,
      passingPercent: 75,
      totalPoints: 3,
      ...(over.quiz ?? {}),
    },
    stats: {
      enrolled: 1,
      submitted: 0,
      inProgress: 1,
      online: 1,
      averageProgress: 0.333,
      notStarted: 0,
      missing: 0,
      needsGrading: 0,
      canBeMarked: 0,
      violations: 0,
      average: null,
      highest: null,
      lowest: null,
      passed: 0,
      ...(over.stats ?? {}),
    },
    feed: over.feed ?? [
      { at: new Date(Date.now() - 60_000).toISOString(), type: 'STARTED', text: 'started the quiz', attemptId: 'attempt-1', studentId: 'student-1', name: 'Ana Santos' },
    ],
    students: over.students ?? [makeStudent()],
  };
}

let currentResults;
let latestLocation = null;

function LocationSpy() {
  latestLocation = useLocation();
  return null;
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 35));
  });
}

function renderResults(initialEntry = '/classes/class-1/quizzes/quiz-1/results') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <LocationSpy />
          <Routes>
            <Route path="/classes/:classId/quizzes/:quizId/results" element={<QuizResults />} />
            <Route path="/classes/:classId/quizzes/:quizId/live" element={<Navigate to="../results" relative="path" replace />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  return {
    container,
    cleanup: () => {
      act(() => root.unmount());
      queryClient.clear();
      container.remove();
    },
  };
}

function setInputValue(input, value) {
  const proto = Object.getPrototypeOf(input);
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  authState.runtime = { realtime: true };
  authState.can = () => true;
  classState.cls = { id: 'class-1', status: 'ACTIVE' };
  classState.canManage = true;
  socketState.current.reset();
  currentResults = makeResults();
  apiMock.get.mockReset();
  apiMock.post.mockReset().mockResolvedValue({});
  apiMock.put.mockReset().mockResolvedValue({});
  apiMock.patch.mockReset().mockResolvedValue({});
  apiMock.delete.mockReset().mockResolvedValue({});
  apiMock.get.mockImplementation((path) => {
    if (path === '/quizzes/quiz-1/results') return Promise.resolve(currentResults);
    if (path === '/attempts/attempt-1') {
      return Promise.resolve({
        id: 'attempt-1',
        attemptNumber: 1,
        status: 'IN_PROGRESS',
        startedAt: currentResults.students[0].attempts[0].startedAt,
        submittedAt: null,
        deadlineAt: currentResults.students[0].attempts[0].deadlineAt,
        lastSavedAt: currentResults.students[0].attempts[0].lastSavedAt,
        underRules: true,
        violationCount: 0,
        progress: { answered: 1, total: 3 },
        student: currentResults.students[0].student,
        quiz: currentResults.quiz,
        terminated: null,
        reopened: null,
        events: [],
        questions: [],
      });
    }
    return Promise.resolve([]);
  });
});

afterEach(() => {
  document.body.innerHTML = '';
  latestLocation = null;
});

describe('unified quiz results and live monitoring', () => {
  it('shows live progress, presence, and clocks directly on results with no separate /live links', async () => {
    const { container, cleanup } = renderResults();
    await flush();

    expect(container.querySelectorAll('a[href$="/live"]').length).toBe(0);
    expect(container.textContent).toContain('Midterm exam');
    expect(container.textContent).toContain('Live updates on');
    expect(container.textContent).toContain('1 active on page');
    expect(container.textContent).toContain('Santos, Ana');
    expect(container.textContent).toContain('Active on page');
    expect(container.textContent).toContain('1 / 3');
    expect(container.textContent).toContain('left');
    expect(container.textContent).not.toContain('Live monitor');

    // Shows polling indicator when real-time sockets are off.
    cleanup();
    authState.runtime = { realtime: false };
    const second = renderResults();
    await flush();
    expect(second.container.textContent).toContain('Refreshing every 5s');
    second.cleanup();
  });

  it('subscribes to quiz:watch, rejoins on connect, filters by quizId, and unwatches on unmount', async () => {
    const { cleanup } = renderResults();
    await flush();

    expect(socketState.current.emit).toHaveBeenCalledWith('quiz:watch', 'quiz-1');
    const initialCalls = apiMock.get.mock.calls.filter(([p]) => p === '/quizzes/quiz-1/results').length;

    // Events for another quiz do not trigger a refetch.
    await act(async () => { socketState.current.trigger('quiz:live', { quizId: 'quiz-other' }); });
    await flush();
    expect(apiMock.get.mock.calls.filter(([p]) => p === '/quizzes/quiz-1/results').length).toBe(initialCalls);

    // Events for this quiz do trigger a refetch.
    await act(async () => { socketState.current.trigger('quiz:live', { quizId: 'quiz-1' }); });
    await flush();
    expect(apiMock.get.mock.calls.filter(([p]) => p === '/quizzes/quiz-1/results').length).toBeGreaterThan(initialCalls);

    // Reconnect re-emits quiz:watch.
    socketState.current.emit.mockClear();
    await act(async () => { socketState.current.trigger('connect'); });
    expect(socketState.current.emit).toHaveBeenCalledWith('quiz:watch', 'quiz-1');

    cleanup();
    expect(socketState.current.emit).toHaveBeenCalledWith('quiz:unwatch', 'quiz-1');
  });

  it('redirects legacy /live URLs straight to /results', async () => {
    const { cleanup } = renderResults('/classes/class-1/quizzes/quiz-1/live');
    await flush();
    expect(latestLocation?.pathname).toBe('/classes/class-1/quizzes/quiz-1/results');
    cleanup();
  });

  it('filters cleanly: Done excludes terminated, search narrows rows, and KPI card toggles writing filter', async () => {
    currentResults = makeResults({
      stats: { enrolled: 3, submitted: 2, inProgress: 1, online: 0, notStarted: 0, needsGrading: 0, violations: 1, average: 100, highest: 100, lowest: 100, passed: 1 },
      students: [
        makeStudent({
          student: { id: 's-1', name: 'Ana Santos', firstName: 'Ana', lastName: 'Santos', studentNumber: '101', enrollmentStatus: 'ENROLLED' },
          status: 'IN_PROGRESS',
          attempts: [{ ...makeStudent().attempts[0], id: 'a-1', online: false, away: true }],
        }),
        makeStudent({
          student: { id: 's-2', name: 'Bea Cruz', firstName: 'Bea', lastName: 'Cruz', studentNumber: '102', enrollmentStatus: 'ENROLLED' },
          status: 'GRADED',
          attempts: [{
            id: 'a-2', attemptNumber: 1, status: 'GRADED', startedAt: '2026-11-24T08:00:00.000Z', submittedAt: '2026-11-24T08:25:00.000Z',
            needsManualGrading: false, totalScore: 3, maxScore: 3, terminated: null, reopened: null, violationCount: 0,
            progress: { answered: 3, total: 3 },
          }],
          countedAttemptId: 'a-2',
          score: 3,
          percent: 100,
          passed: true,
          lastSubmittedAt: '2026-11-24T08:25:00.000Z',
        }),
        makeStudent({
          student: { id: 's-3', name: 'Carl Reyes', firstName: 'Carl', lastName: 'Reyes', studentNumber: '103', enrollmentStatus: 'ENROLLED' },
          status: 'TERMINATED',
          attempts: [{
            id: 'a-3', attemptNumber: 1, status: 'SUBMITTED', startedAt: '2026-11-24T08:00:00.000Z', submittedAt: '2026-11-24T08:10:00.000Z',
            needsManualGrading: false, totalScore: null, maxScore: 3,
            terminated: { at: '2026-11-24T08:10:00.000Z', kind: 'LEFT_PAGE', text: 'left the quiz page', secondsLeft: 1800 },
            reopened: null, violationCount: 1, progress: { answered: 1, total: 3 },
          }],
        }),
      ],
    });

    const { container, cleanup } = renderResults();
    await flush();

    // Away writer is clearly labeled.
    expect(container.textContent).toContain('Writing · away');
    expect(container.textContent).toContain('Left the quiz page');

    // "Done" pill excludes the terminated student.
    const donePill = [...container.querySelectorAll('[role="group"][aria-label="Filter students"] button')].find((b) => b.textContent.startsWith('Done'));
    await act(async () => { donePill.click(); });
    expect(container.querySelector('tbody').textContent).toContain('Cruz, Bea');
    expect(container.querySelector('tbody').textContent).not.toContain('Reyes, Carl');
    expect(container.querySelector('tbody').textContent).not.toContain('Santos, Ana');

    // Clicking the "Taking now" KPI card switches to writing.
    const takingCard = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('Taking now'));
    await act(async () => { takingCard.click(); });
    expect(container.querySelector('tbody').textContent).toContain('Santos, Ana');
    expect(container.querySelector('tbody').textContent).not.toContain('Cruz, Bea');

    // Reset + search by student number.
    const resetBtn = [...container.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Reset');
    await act(async () => { resetBtn.click(); });
    const searchInput = container.querySelector('input[aria-label="Find a student"]');
    await act(async () => { setInputValue(searchInput, '103'); });
    expect(container.querySelector('tbody').textContent).toContain('Reyes, Carl');
    expect(container.querySelector('tbody').textContent).not.toContain('Santos, Ana');

    cleanup();
  });

  it('expands a row for recent activity & reopen with continueBy on a closed quiz, and hides write actions when archived', async () => {
    currentResults = makeResults({
      quiz: { availableUntil: '2025-01-01T00:00:00.000Z' },
      stats: { enrolled: 1, submitted: 1, inProgress: 0, violations: 1 },
      feed: [
        { at: new Date(Date.now() - 30_000).toISOString(), type: 'VIOLATION', text: 'left the quiz page — attempt ended', attemptId: 'a-term', studentId: 'student-1', name: 'Ana Santos' },
      ],
      students: [makeStudent({
        status: 'TERMINATED',
        attempts: [{
          id: 'a-term', attemptNumber: 1, status: 'SUBMITTED', startedAt: '2026-11-24T08:00:00.000Z', submittedAt: '2026-11-24T08:10:00.000Z',
          needsManualGrading: false, totalScore: null, maxScore: 3,
          terminated: { at: '2026-11-24T08:10:00.000Z', kind: 'LEFT_PAGE', text: 'left the quiz page', secondsLeft: 1800 },
          reopened: null, violationCount: 1, progress: { answered: 1, total: 3 },
        }],
      })],
    });

    const { container, cleanup } = renderResults();
    await flush();

    const expandBtn = container.querySelector('button[aria-label^="Show details for"]');
    await act(async () => { expandBtn.click(); });
    expect(container.textContent).toContain('left the quiz page — attempt ended');

    const reopenBtn = [...container.querySelectorAll('tbody button')].find((b) => b.textContent.includes('Reopen the attempt'));
    expect(reopenBtn).toBeTruthy();
    await act(async () => { reopenBtn.click(); });
    await flush();

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain('Reopen this attempt');
    expect(dialog.textContent).toMatch(/Empty = the time that was left: 30 minutes/);
    expect(dialog.textContent).toContain('The quiz has closed');

    const submit = [...dialog.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Reopen');
    await act(async () => { submit.click(); });
    await flush();
    expect(apiMock.post).toHaveBeenCalledWith('/attempts/a-term/reopen', {});
    cleanup();

    // Archived class: write actions are hidden.
    classState.cls = { id: 'class-1', status: 'ARCHIVED' };
    const archived = renderResults();
    await flush();
    expect(archived.container.querySelector('button[aria-label^="More for"]')).toBeNull();
    await act(async () => { archived.container.querySelector('button[aria-label^="Show details for"]').click(); });
    expect(archived.container.querySelector('tbody').textContent).not.toContain('Reopen the attempt');
    expect(archived.container.querySelector('tbody').textContent).not.toContain('Remove attempt');
    archived.cleanup();
  });

  it('filters, clears, and restores the Activity tab, preserving tab query param when opening and closing an attempt', async () => {
    currentResults = makeResults({
      feed: [
        { at: new Date(Date.now() - 10_000).toISOString(), type: 'VIOLATION', text: 'left the quiz page — warning 1', attemptId: 'attempt-1', studentId: 'student-1', name: 'Ana Santos' },
        { at: new Date(Date.now() - 20_000).toISOString(), type: 'SUBMITTED', text: 'handed in the quiz', attemptId: 'attempt-2', studentId: 'student-2', name: 'Bea Cruz' },
      ],
    });
    const { container, cleanup } = renderResults();
    await flush();

    const activityTab = [...container.querySelectorAll('[role="tab"]')].find((t) => t.textContent.includes('Activity'));
    await act(async () => { activityTab.click(); });
    await flush();
    expect(latestLocation?.search).toContain('tab=activity');

    // Filter to Violations.
    const violBtn = [...container.querySelectorAll('[role="group"][aria-label="Filter activity"] button')].find((b) => b.textContent.trim() === 'Violations');
    await act(async () => { violBtn.click(); });
    expect(container.textContent).toContain('warning 1');
    expect(container.textContent).not.toContain('handed in the quiz');

    // Open attempt preserves tab=activity; closing returns with tab=activity intact.
    const viewBtn = [...container.querySelectorAll('ul button')].find((b) => b.textContent.trim() === 'View');
    await act(async () => { viewBtn.click(); });
    await flush();
    expect(latestLocation?.search).toContain('tab=activity');
    expect(latestLocation?.search).toContain('attempt=attempt-1');

    const doneBtn = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === 'Done');
    await act(async () => { doneBtn.click(); });
    await flush();
    expect(latestLocation?.search).toBe('?tab=activity');

    // Clear and restore.
    const clearBtn = [...container.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Clear');
    await act(async () => { clearBtn.click(); });
    expect(container.textContent).toContain('Nothing new since you cleared the feed.');
    const restoreBtn = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('Show earlier activity'));
    await act(async () => { restoreBtn.click(); });
    expect(container.textContent).toContain('warning 1');

    cleanup();
  });

  it('offers an excuse without rendering duplicate Excused badges, and handles an empty roster', async () => {
    currentResults = makeResults({
      stats: { enrolled: 2, inProgress: 0, submitted: 0, missing: 1, excused: 1 },
      students: [
        makeStudent({ status: 'MISSING', attempts: [], excused: null }),
        makeStudent({
          student: { id: 'student-2', name: 'Bea Cruz', firstName: 'Bea', lastName: 'Cruz', studentNumber: '2026-0002', enrollmentStatus: 'ENROLLED' },
          status: 'EXCUSED',
          attempts: [],
          excused: { at: '2026-11-24T08:00:00.000Z', reason: 'Sick leave', by: 'Prof. Reyes' },
        }),
      ],
    });
    const { container, cleanup } = renderResults();
    await flush();

    // Only one "Excused" badge in the excused student's row (never duplicated).
    const rows = [...container.querySelectorAll('tbody tr')];
    const excusedRow = rows.find((r) => r.textContent.includes('Cruz, Bea'));
    const excusedBadges = [...excusedRow.querySelectorAll('span')].filter((el) => el.textContent.trim() === 'Excused');
    expect(excusedBadges.length).toBe(1);

    // Excuse action posts to API.
    const menuButton = container.querySelector('button[aria-label="More for Ana Santos"]');
    await act(async () => { menuButton.click(); });
    await flush();
    const excuseItem = [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent.includes('Excuse from this quiz'));
    await act(async () => { excuseItem.click(); });
    await flush();
    const save = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === 'Excuse');
    await act(async () => { save.click(); });
    await flush();
    expect(apiMock.post).toHaveBeenCalledWith('/quizzes/quiz-1/excusals', expect.objectContaining({ studentId: 'student-1' }));
    cleanup();

    // Empty class roster.
    currentResults = makeResults({ stats: { enrolled: 0, inProgress: 0, submitted: 0 }, students: [], feed: [] });
    const empty = renderResults();
    await flush();
    expect(empty.container.textContent).toContain('No students enrolled yet');
    empty.cleanup();
  });
});
