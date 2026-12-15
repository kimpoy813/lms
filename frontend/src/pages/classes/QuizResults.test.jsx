import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import QuizResults from './QuizResults.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = vi.fn();

const { mockResults } = vi.hoisted(() => ({
  mockResults: {
    quiz: {
      id: 'quiz-1',
      title: 'Midterm exam',
      kind: 'EXAM',
      resultVisibility: 'IMMEDIATE',
      resultsPublishedAt: null,
      strictMode: true,
      violationWarnings: 0,
      passingPercent: null,
      totalPoints: 3,
    },
    stats: { submitted: 0, inProgress: 1, needsGrading: 0, canBeMarked: 0, violations: 0, average: null, highest: null, lowest: null, passed: 0 },
    students: [{
      student: { id: 'student-1', name: 'Ana Santos', firstName: 'Ana', lastName: 'Santos', studentNumber: 'S-1', enrollmentStatus: 'ENROLLED' },
      status: 'IN_PROGRESS',
      attempts: [{
        id: 'attempt-1',
        attemptNumber: 1,
        status: 'IN_PROGRESS',
        startedAt: '2026-11-24T08:00:00.000Z',
        submittedAt: null,
        needsManualGrading: false,
        totalScore: null,
        maxScore: 3,
        terminated: null,
        reopened: null,
        violationCount: 0,
        progress: { answered: 1, total: 3 },
        lastSavedAt: '2026-11-24T08:05:00.000Z',
        deadlineAt: '2026-11-24T08:30:00.000Z',
      }],
      countedAttemptId: null,
      score: null,
      percent: null,
      passed: null,
      lastSubmittedAt: null,
    }],
  },
}));

vi.mock('../../auth/AuthContext.jsx', () => ({
  useAuth: () => ({ can: () => true }),
}));

vi.mock('./useClass.js', () => ({
  useClass: () => ({ cls: { id: 'class-1', status: 'ACTIVE' }, canManage: true, base: '/classes/class-1' }),
}));

vi.mock('../../lib/api.js', () => ({
  api: {
    get: vi.fn((path) => (path === '/quizzes/quiz-1/results' ? Promise.resolve(mockResults) : Promise.resolve({}))),
    post: vi.fn().mockResolvedValue({}),
    put: vi.fn().mockResolvedValue({}),
    patch: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
    download: vi.fn().mockResolvedValue(undefined),
  },
}));

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

function renderResults() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/classes/class-1/quizzes/quiz-1/results']}>
          <Routes>
            <Route path="/classes/:classId/quizzes/:quizId/results" element={<QuizResults />} />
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

afterEach(() => {
  document.body.innerHTML = '';
});

describe('excusing a student', () => {
  it('offers an excuse with a reason, and marks a missed quiz as excused rather than missed', async () => {
    // This test needs a different class: put it back afterwards for the others.
    const before = { students: mockResults.students, stats: mockResults.stats };
    mockResults.students = [{
      ...mockResults.students[0],
      status: 'MISSING',
      attempts: [],
      countedAttemptId: null,
      excused: null,
    }];
    mockResults.stats = { ...mockResults.stats, inProgress: 0 };
    const { api } = await import('../../lib/api.js');
    const { container, cleanup } = renderResults();
    await flush();

    // The missed quiz is named as missed until the teacher excuses the student...
    expect(container.textContent).toContain('Missed');

    // ...and the row offers the excuse in its menu.
    const menuButton = container.querySelector('button[aria-label^="More for"]');
    expect(menuButton).toBeTruthy();
    await act(async () => { menuButton.click(); });
    await flush();
    const excuseItem = [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent.includes('Excuse from this quiz'));
    expect(excuseItem).toBeTruthy();
    await act(async () => { excuseItem.click(); });
    await flush();

    // A reason can be written, and excusing posts it.
    expect(document.body.textContent).toContain('excuse');
    const save = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Excuse' && button.closest('[role="dialog"]'));
    await act(async () => { save.click(); });
    await flush();
    expect(api.post).toHaveBeenCalledWith('/quizzes/quiz-1/excusals', expect.objectContaining({ studentId: 'student-1' }));

    cleanup();
    Object.assign(mockResults, before);
  });
});

describe('the live banner (the monitor is its own page)', () => {
  function makeFinishedStudent(index, over = {}) {
    return {
      student: { id: `student-${index}`, name: `Bea Cruz`, firstName: 'Bea', lastName: 'Cruz', studentNumber: `S-${index}`, enrollmentStatus: 'ENROLLED' },
      status: 'GRADED',
      attempts: [{
        id: `attempt-${index}`, attemptNumber: 1, status: 'GRADED', startedAt: '2026-11-24T08:00:00.000Z', submittedAt: '2026-11-24T08:25:00.000Z',
        needsManualGrading: false, totalScore: 3, maxScore: 3, terminated: null, reopened: null, violationCount: 0, ...over,
      }],
      countedAttemptId: `attempt-${index}`,
      score: 3,
      percent: 100,
      passed: true,
      lastSubmittedAt: '2026-11-24T08:25:00.000Z',
    };
  }

  it('points to the Live monitor instead of showing the same thing again', async () => {
    const { container, cleanup } = renderResults();
    await flush();

    // The banner names what is happening and where to watch it…
    expect(container.textContent).toContain('taking this');
    expect(container.textContent).toContain('Watch progress, presence and clocks on the Live monitor');
    // …and the page itself does not repeat the monitor's roster (no progress rows or save times).
    expect(container.textContent).not.toContain('1 of 3 questions answered');
    expect(container.textContent).not.toContain('Last saved');
    expect(container.querySelector('input[aria-label="Filter live students"]')).toBeNull();
    // The way there: the banner button, the header button and the "Taking now" card.
    expect([...container.querySelectorAll('a[href$="/live"]')].length).toBeGreaterThanOrEqual(2);

    cleanup();
  });

  it('keeps the record: scores, statuses and the decisions', async () => {
    const before = { students: mockResults.students, stats: mockResults.stats };
    mockResults.students = [
      makeFinishedStudent(2),
      { ...makeFinishedStudent(3), status: 'TERMINATED', score: null, percent: null, passed: null,
        attempts: [{ id: 'attempt-3', attemptNumber: 1, status: 'SUBMITTED', startedAt: '2026-11-24T08:00:00.000Z', submittedAt: '2026-11-24T08:10:00.000Z', needsManualGrading: false, totalScore: null, maxScore: 3, terminated: { at: '2026-11-24T08:10:00.000Z', kind: 'LEFT_PAGE', text: 'left the quiz page' }, reopened: null, violationCount: 1 }] },
    ];
    mockResults.stats = { ...mockResults.stats, inProgress: 0, submitted: 2, violations: 1, average: 100, highest: 100, lowest: 100 };

    const { container, cleanup } = renderResults();
    await flush();

    // No live banner when nobody is writing.
    expect(container.textContent).not.toContain('Watch progress, presence and clocks');
    expect(container.textContent).toContain('No active attempts');
    // The record: the score of the graded student and the violation waiting for a decision.
    expect(container.textContent).toContain('3');
    expect(container.textContent).toContain('ended for a rule violation');
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Decide')).toBe(true);

    cleanup();
    Object.assign(mockResults, before);
  });
});
